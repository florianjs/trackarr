import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import sharp from 'sharp';
import { optimizePoster, PosterError, POSTER_WIDTH } from '../server/utils/poster';

vi.stubGlobal('createError', (o: { statusCode: number; message: string }) =>
  Object.assign(new Error(o.message), { statusCode: o.statusCode })
);
const { toTmdbResult, findTmdbTitle, downloadTmdbPoster, downloadTmdbBackdrop } = await import('../server/utils/tmdb');

const image = (width: number, height: number, format: 'png' | 'jpeg' | 'gif' = 'png') =>
  sharp({ create: { width, height, channels: 3, background: '#336699' } })
    .withMetadata({ exif: { IFD0: { Copyright: 'secret camera' } } })
    [format]()
    .toBuffer();

describe('optimizePoster', () => {
  it('re-encodes a large image as a 500 px wide WebP without metadata', async () => {
    const out = await optimizePoster(await image(1400, 2100));
    const meta = await sharp(out).metadata();
    expect(meta.format).toBe('webp');
    expect(meta.width).toBe(POSTER_WIDTH);
    expect(meta.height).toBe(750);
    expect(meta.exif).toBeUndefined();
  });

  it('stores wide banners without metadata at up to 2400 pixels', async () => {
    const out = await optimizePoster(await image(3000, 1500), 'banner');
    const meta = await sharp(out).metadata();
    expect([meta.format, meta.width, meta.height]).toEqual(['webp', 2400, 1200]);
    expect(meta.exif).toBeUndefined();
  });

  it('never enlarges a small image', async () => {
    const meta = await sharp(await optimizePoster(await image(200, 300, 'jpeg'))).metadata();
    expect([meta.width, meta.height]).toEqual([200, 300]);
  });

  it('caps very tall images', async () => {
    const meta = await sharp(await optimizePoster(await image(500, 3000))).metadata();
    expect(meta.height).toBe(900);
  });

  it('refuses GIF and anything that is not an image', async () => {
    await expect(optimizePoster(await image(10, 10, 'gif'))).rejects.toBeInstanceOf(PosterError);
    await expect(optimizePoster(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"/>'))).rejects.toBeInstanceOf(PosterError);
  });

  it('refuses a truncated image', async () => {
    const png = await image(800, 1200);
    await expect(optimizePoster(png.subarray(0, 200))).rejects.toBeInstanceOf(PosterError);
  });
});

describe('toTmdbResult', () => {
  it('reads movies and TV shows', () => {
    expect(
      toTmdbResult({ media_type: 'movie', id: 603, title: 'The Matrix', original_title: 'The Matrix', release_date: '1999-03-30', poster_path: '/abc.jpg' })
    ).toEqual({ id: 603, kind: 'movie', title: 'The Matrix', originalTitle: null, year: 1999, posterPath: '/abc.jpg' });
    expect(toTmdbResult({ id: 1399, name: 'Game of Thrones', first_air_date: '', poster_path: null }, 'tv')).toMatchObject({
      kind: 'tv',
      year: null,
      posterPath: null,
    });
  });

  it('drops people, broken entries and odd poster paths', () => {
    expect(toTmdbResult({ media_type: 'person', id: 1, name: 'Keanu' })).toBeNull();
    expect(toTmdbResult({ media_type: 'movie', id: '603', title: 'x' })).toBeNull();
    expect(toTmdbResult({ media_type: 'movie', id: 1, title: 'x', poster_path: '/../../etc' })?.posterPath).toBeNull();
    expect(toTmdbResult({ media_type: 'movie', id: 1, title: 'x', poster_path: 'https://evil/x.jpg' })?.posterPath).toBeNull();
  });
});

describe('TMDB lookups', () => {
  const calls: string[] = [];
  beforeEach(() => {
    calls.length = 0;
    process.env.TMDB_API_KEY = '0123456789abcdef0123456789abcdef';
    vi.stubGlobal('fetch', async (url: URL | string) => {
      const u = new URL(String(url));
      calls.push(u.pathname + u.search);
      if (u.pathname.endsWith('/movie/42')) return new Response('{}', { status: 404 });
      if (u.pathname.endsWith('/tv/42')) return Response.json({ id: 42, name: 'Show', poster_path: '/show.jpg' });
      if (u.pathname.includes('/find/')) return Response.json({ movie_results: [{ id: 7, title: 'Film', poster_path: '/film.jpg' }], tv_results: [] });
      return Response.json({}, { status: 500 });
    });
  });
  afterEach(() => {
    delete process.env.TMDB_API_KEY;
    vi.unstubAllGlobals();
    vi.stubGlobal('createError', (o: { statusCode: number; message: string }) =>
      Object.assign(new Error(o.message), { statusCode: o.statusCode })
    );
  });

  it('tries the TMDb id as a movie, then as a show', async () => {
    expect(await findTmdbTitle({ tmdbId: 42 })).toMatchObject({ kind: 'tv', posterPath: '/show.jpg' });
    expect(calls.every((c) => c.includes('api_key='))).toBe(true);
  });

  it('falls back to the IMDb id', async () => {
    expect(await findTmdbTitle({ imdbId: 'tt0133093' })).toMatchObject({ id: 7, kind: 'movie' });
    expect(calls[0]).toContain('external_source=imdb_id');
  });

  it('keeps searching for a poster when the first title only has a backdrop', async () => {
    const movie = { id: 42, title: 'Film', backdrop_path: '/landscape.jpg' };
    const tv = { id: 42, name: 'Show', poster_path: '/show.jpg' };
    vi.stubGlobal('fetch', async (url: URL | string) => {
      const { pathname } = new URL(String(url));
      if (pathname.endsWith('/movie/42')) return Response.json(movie);
      if (pathname.endsWith('/tv/42')) return Response.json(tv);
      return Response.json({ movie_results: [movie], tv_results: [tv] });
    });

    await expect(findTmdbTitle({ tmdbId: 42 })).resolves.toMatchObject({ kind: 'tv', posterPath: '/show.jpg' });
    await expect(findTmdbTitle({ imdbId: 'tt0133093' })).resolves.toMatchObject({ kind: 'tv', posterPath: '/show.jpg' });
    await expect(findTmdbTitle({ tmdbId: 42, artwork: 'any' })).resolves.toMatchObject({ kind: 'movie', backdropPath: '/landscape.jpg' });
    await expect(findTmdbTitle({ tmdbId: 42, artwork: 'banner' })).resolves.toMatchObject({ kind: 'movie', backdropPath: '/landscape.jpg' });
  });

  it('only downloads plain TMDB poster paths', async () => {
    await expect(downloadTmdbPoster('/../x')).rejects.toMatchObject({ statusCode: 400 });
    await expect(downloadTmdbBackdrop('https://example.test/wide.jpg')).rejects.toMatchObject({ statusCode: 400 });
  });
});
