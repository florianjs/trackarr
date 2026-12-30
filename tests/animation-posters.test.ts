import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import sharp from 'sharp';
import { batchAnimationPoster, downloadAnimationPoster, parseAnimationPoster, searchAnimation } from '../server/utils/animationPosters';
import { POSTER_MAX_INPUT_BYTES, POSTER_NAME_RE } from '../server/utils/poster';
import { applyPosterChoice } from '../app/utils/posterChoice';

const mocks = vi.hoisted(() => ({
  settings: vi.fn(), editor: vi.fn(), replace: vi.fn(), auth: vi.fn(), limit: vi.fn(),
}));
vi.mock('../server/utils/settings', () => ({ getArtworkEnrichmentSettings: mocks.settings }));
vi.mock('../server/utils/adminAuth', () => ({ requireAuthSession: mocks.auth }));
vi.mock('../server/utils/rateLimit', () => ({ rateLimit: mocks.limit, RATE_LIMITS: { search: 'search' } }));
vi.mock('../server/utils/posterAccess', () => ({ requirePosterEditor: mocks.editor, replacePoster: mocks.replace }));
vi.mock('../server/utils/tmdb', () => ({}));
vi.mock('../app/utils/webp', () => ({}));
vi.mock('../server/utils/schemas', () => ({
  validateBody: (body: unknown, schema: { parse(value: unknown): unknown }) => schema.parse(body),
}));

const fetcher = vi.fn();
const cover = 'https://s4.anilist.co/file/anilistcdn/media/anime/cover/large/bx42-Az.png';
const anime = {
  id: 42, idMal: 32, title: { romaji: 'Title', native: '作品' }, format: 'MOVIE',
  startDate: { year: 2001 }, coverImage: { extraLarge: cover },
};
const animation = {
  id: 123, name: 'Cartoon', type: 'Animation', premiered: '1999-02-02',
  image: { original: 'https://static.tvmaze.com/uploads/images/original_untouched/633/1584696.jpg' },
};
const page = (...media: unknown[]) => Response.json({ data: { Page: { media } } });

beforeEach(() => {
  vi.stubGlobal('fetch', fetcher);
  vi.stubGlobal('createError', (error: object) => Object.assign(new Error(), error));
  vi.stubGlobal('defineEventHandler', (handler: unknown) => handler);
  vi.stubGlobal('getHeader', () => 'application/json');
  vi.stubGlobal('readBody', (body: unknown) => body);
  mocks.settings.mockResolvedValue({ anilist: true, tvmaze: true });
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.resetAllMocks();
});

describe('manual animation poster search', () => {
  it('requires a session, limits requests and rejects invalid sources and searches', async () => {
    const handler = (await import('../server/api/animation/search.post')).default;
    mocks.auth.mockRejectedValueOnce(new Error('signed out'));
    await expect(handler({ source: 'tvmaze', q: 'Title' } as never)).rejects.toThrow('signed out');
    expect(mocks.limit).toHaveBeenCalledWith(expect.anything(), 'search');
    for (const body of [{ source: 'other', q: 'Title' }, { source: 'anilist', q: ' ' }, { source: 'tvmaze', q: 'a'.repeat(201) }]) {
      await expect(handler(body as never)).rejects.toThrow();
    }
    expect(fetcher).not.toHaveBeenCalled();
  });

  it.each(['anilist', 'tvmaze'] as const)('blocks search and saving when %s is off', async source => {
    mocks.settings.mockResolvedValue({ anilist: true, tvmaze: true, [source]: false });
    await expect(searchAnimation(source, 'Title')).rejects.toMatchObject({ statusCode: 404 });
    await expect(downloadAnimationPoster(source, 42)).rejects.toMatchObject({ statusCode: 404 });
    expect(fetcher).not.toHaveBeenCalled();
  });

  it.each(['mal:32', 'https://myanimelist.net/anime/32/example?ref=private'])('only sends a MAL ID to AniList for %s', async text => {
    fetcher.mockResolvedValueOnce(page(anime, null, { id: 4 }));
    expect(await searchAnimation('anilist', text)).toEqual([{
      id: 42, malId: 32, title: 'Title', originalTitle: '作品', year: 2001, kind: 'movie', hasPoster: true,
    }]);
    expect(fetcher).toHaveBeenCalledExactlyOnceWith('https://graphql.anilist.co', expect.objectContaining({ redirect: 'error' }));
    expect(JSON.parse(fetcher.mock.calls[0]![1].body).variables).toEqual({ idMal: 32 });
  });

  it('uses GraphQL variables, keeps numeric titles and never follows pasted links', async () => {
    fetcher.mockResolvedValueOnce(page({ ...anime, coverImage: null }));
    expect(await searchAnimation('anilist', '86')).toMatchObject([{ hasPoster: false }]);
    expect(JSON.parse(fetcher.mock.calls[0]![1].body).variables).toEqual({ search: '86' });
    await expect(searchAnimation('anilist', 'https://other.invalid/anime/42')).rejects.toMatchObject({ statusCode: 400 });
    expect(fetcher).toHaveBeenCalledTimes(1);
  });

  it('only returns animated TVmaze shows, with no external image URLs', async () => {
    fetcher.mockResolvedValueOnce(Response.json([{ show: animation }, { show: { ...animation, type: 'Scripted' } }]));
    expect(await searchAnimation('tvmaze', 'A & B')).toEqual([{
      id: 123, title: 'Cartoon', kind: 'tv', originalTitle: null, year: 1999, hasPoster: true,
    }]);
    await expect(searchAnimation('tvmaze', 'https://myanimelist.net/anime/1')).rejects.toMatchObject({ statusCode: 400 });
    expect(fetcher).toHaveBeenCalledExactlyOnceWith('https://api.tvmaze.com/search/shows?q=A%20%26%20B', expect.anything());
  });

  it('retains the English title and sends only plain synopsis text for descriptions', async () => {
    fetcher.mockResolvedValueOnce(page({
      ...anime, title: { ...anime.title, english: 'Example' },
      description: '<p>Story<br>text</p><img src="https://invalid.example/path"><script>bad()</script>',
    }));
    expect(await searchAnimation('anilist', 'Example')).toMatchObject([{ englishTitle: 'Example', overview: 'Story\ntext' }]);
  });

  it('decodes synopsis entities exactly once', async () => {
    fetcher.mockResolvedValueOnce(page({ ...anime, description: 'A &lt; B &gt; C &amp; D &amp;lt; E' }));
    expect(await searchAnimation('anilist', 'Example')).toMatchObject([{ overview: 'A < B > C & D &lt; E' }]);
  });

  it('handles GraphQL errors and rate limits without trying a second provider', async () => {
    fetcher.mockResolvedValueOnce(Response.json({ errors: [{}], data: { Page: { media: [] } } }))
      .mockResolvedValueOnce(new Response(null, { status: 429 }));
    await expect(searchAnimation('anilist', 'Title')).rejects.toMatchObject({ statusCode: 502 });
    await expect(searchAnimation('anilist', 'Title')).rejects.toMatchObject({ statusCode: 429 });
    expect(fetcher).toHaveBeenCalledTimes(2);
  });
});

describe('poster selection', () => {
  it('validates batch selections and still checks opt-in on cache hits', async () => {
    for (const invalid of ['anilist:-1', 'other:2', 'tvmaze:1:2', 'anilist:2147483648']) {
      expect(() => parseAnimationPoster(invalid)).toThrow();
    }
    const selected = parseAnimationPoster('anilist:42');
    const png = await sharp({ create: { width: 20, height: 30, channels: 3, background: 'blue' } }).png().toBuffer();
    fetcher.mockResolvedValueOnce(page(anime)).mockResolvedValueOnce(new Response(png));
    const data = await batchAnimationPoster(selected);
    expect((await sharp(data!).metadata()).format).toBe('webp');
    expect(await batchAnimationPoster(selected)).toBe(data);
    mocks.settings.mockResolvedValue({ anilist: false });
    expect(await batchAnimationPoster(selected)).toBeNull();
    expect(fetcher).toHaveBeenCalledTimes(2);
  });

  it('sends a provider ID without overwriting TMDB fields and never offers banners', async () => {
    const local = vi.fn().mockResolvedValue({ poster: 'saved.webp' });
    vi.stubGlobal('$fetch', local);
    const choice = { kind: 'anilist', providerId: 42, label: 'title' } as const;
    expect(await applyPosterChoice('hash', choice)).toBe('saved.webp');
    await expect(applyPosterChoice('hash', choice, 'banner')).rejects.toThrow();
    expect(local).toHaveBeenCalledExactlyOnceWith('/api/torrents/hash/poster', {
      method: 'POST', body: { source: 'anilist', providerId: 42 },
    });
  });

  it('rejects mismatched IDs, unapproved CDN paths and disabled providers before fetching images', async () => {
    fetcher.mockResolvedValueOnce(page({ ...anime, id: 99 }))
      .mockResolvedValueOnce(page({ ...anime, coverImage: { extraLarge: 'https://s4.anilist.co.evil.invalid/image.png' } }))
      .mockResolvedValueOnce(Response.json({ ...animation, image: { original: cover } }));
    await expect(downloadAnimationPoster('anilist', 42)).rejects.toMatchObject({ statusCode: 404 });
    await expect(downloadAnimationPoster('anilist', 42)).rejects.toMatchObject({ statusCode: 404 });
    await expect(downloadAnimationPoster('tvmaze', 123)).rejects.toMatchObject({ statusCode: 404 });
    mocks.settings.mockResolvedValueOnce({ anilist: true }).mockResolvedValueOnce({ anilist: false });
    fetcher.mockResolvedValueOnce(page(anime));
    await expect(downloadAnimationPoster('anilist', 42)).rejects.toMatchObject({ statusCode: 404 });
    expect(fetcher).toHaveBeenCalledTimes(4);
  });

  it('caps image bodies without a content length', async () => {
    fetcher.mockResolvedValueOnce(page(anime)).mockResolvedValueOnce(new Response(new Uint8Array(POSTER_MAX_INPUT_BYTES + 1)));
    await expect(downloadAnimationPoster('anilist', 42)).rejects.toMatchObject({ statusCode: 502 });
    expect(fetcher).toHaveBeenLastCalledWith(cover, expect.objectContaining({ redirect: 'error' }));
  });

  it('authorizes edits and stores only re-encoded local WebP files', async () => {
    const handler = (await import('../server/api/torrents/[hash]/poster.post')).default;
    const body = { source: 'tvmaze', providerId: 123 };
    mocks.editor.mockRejectedValueOnce(new Error('not owner')).mockResolvedValue({ id: 1 });
    await expect(handler(body as never)).rejects.toThrow('not owner');
    await expect(handler({ ...body, providerId: -1 } as never)).rejects.toMatchObject({ statusCode: 400 });
    expect(fetcher).not.toHaveBeenCalled();
    const png = await sharp({ create: { width: 600, height: 900, channels: 3, background: 'blue' } }).png().toBuffer();
    fetcher.mockResolvedValueOnce(Response.json(animation)).mockResolvedValueOnce(new Response(png));
    const result = await handler(body as never);
    expect(fetcher).toHaveBeenNthCalledWith(1, 'https://api.tvmaze.com/shows/123', expect.anything());
    expect(fetcher).toHaveBeenLastCalledWith(animation.image.original, expect.objectContaining({ redirect: 'error' }));
    expect(result.poster).toMatch(POSTER_NAME_RE);
    const [torrent, file] = mocks.replace.mock.calls[0]!;
    expect(torrent.id).toBe(1);
    expect(file.name).toBe(result.poster);
    expect(await sharp(file.data).metadata()).toMatchObject({ format: 'webp', width: 500 });
  });
});
