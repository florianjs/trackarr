import { afterEach, describe, expect, it, vi } from 'vitest';
import bencode from 'bencode';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { runSeeds } from '../tools/upload-cli/seed';
import { missingCategories } from '../server/db/defaultCategories';
import { prepareSeed } from '../shared/utils/release/crossSeed';
import { createSeedDraft, matchReleaseTitle, needsReview, pickSeedTitle, suggestSeedTitle } from '../shared/utils/release/seedDraft';
import { SeedClient } from '../shared/utils/release/seedClient';
import { connectQbit } from '../tools/upload-cli/qbittorrent';

const categories = missingCategories([]);
const source = 'new.example';
const signal = new AbortController().signal;
const file = (name: string) => bencode.encode({
  info: { private: 1, name, length: 10, 'piece length': 16384, pieces: Buffer.alloc(20) },
});
const preview = (name: string) => prepareSeed(file(name), 'cross-seed', source);
const draft = (name: string) => createSeedDraft(preview(name), categories, 'fr');
const film = { id: 21, kind: 'movie' as const, year: 2011, title: 'Échos', originalTitle: null,
  hasPoster: true, overview: 'Une île [img]test[/img]' };

afterEach(() => vi.unstubAllGlobals());

describe('batch release metadata', () => {
  it('uses Arabic for the draft and its optional TMDB search', async () => {
    const d = createSeedDraft(preview('Voyage.S02E03.1080p.mkv'), categories, 'ar');
    for (const text of ['الموسم 2', 'الحلقة 3', 'الفيديو', 'الملفات', 'بايت']) {
      expect(d.description).toContain(text);
    }
    const fetch = vi.fn(async (_url: string) => Response.json([]));
    vi.stubGlobal('fetch', fetch);
    await new SeedClient('cross-seed', source, 10).enrich(d, signal);
    expect(fetch.mock.calls[0]?.[0]).toContain('language=ar');
  });

  it.each([
    ['Delta.2025.MULTI.2160p.WEB-DL.x265-GROUP.mkv', 'movies-uhd'],
    ['Delta.S01E03.VOSTFR.720p.HEVC.mkv', 'tv-hd'],
    ['Delta.Saison.2.1080p.mkv', 'tv-hd'],
    ['Piano.flac', 'audio-flac'], ['Console.xci', 'games-switch'], ['Book.epub', 'books-epub'],
    ['Editor.dmg', 'software-mac'], ['Indie.GOG.2024.iso', 'games-pc'],
  ])('selects a real category from %s', (name, slug) => {
    const d = draft(name!);
    expect(categories.find(c => c.id === d.categoryId)?.slug).toBe(slug);
    expect(needsReview(d)).toBe(false);
  });

  it('uses the largest nested file and does not invent an episode for a whole season', () => {
    const bytes = bencode.encode({ info: { name: 'Voyage.S02', 'piece length': 16384, pieces: Buffer.alloc(20),
      files: [{ path: ['info.txt'], length: 1 }, { path: ['Voyage.S02E03.VFF.1080p.WEB-DL.x264-TEAM.mkv'], length: 200 }] } });
    const item = prepareSeed(bytes, 'cross-seed', source);
    const d = createSeedDraft(item, categories, 'fr');
    expect(d.release.episode).toBeNull();
    expect(d.kind).toBe('tv');
    for (const token of ['Saison 2', '1080p', 'X264', 'VFF', 'TEAM', 'WEB-DL', 'Fichiers (2)']) {
      expect(d.description).toContain(token);
    }
    expect(d.description).not.toContain('info.txt');
  });

  it('keeps unknown content uncategorized and supports custom root names', () => {
    expect(needsReview(draft('unknown.bin'))).toBe(true);
    const [root] = categories.filter(c => c.slug === 'movies');
    const custom = { ...root!, slug: 'cinema-maison', name: 'Cinéma indépendant' };
    expect(createSeedDraft(preview('Movie.mkv'), [custom], 'en').categoryId).toBe(custom.id);
    expect(createSeedDraft(preview('Movie.mkv'), [], 'en').categoryId).toBe('');
  });

  it('limits suggestions by kind, title and year and never overwrites an edited description', () => {
    const d = draft('Echos.2011.1080p.mkv');
    suggestSeedTitle(d, [{ ...film, kind: 'tv' }, { ...film, year: 1990 }, film]);
    expect(d.title?.id).toBe(21);
    expect(d.poster).toBe(true);
    expect(d.description).toContain('Une île (img)test(/img)');
    suggestSeedTitle(d, [film, { ...film, id: 22 }]);
    expect(d.title).toBeUndefined();
    expect(d.description).not.toContain('Une île');
    expect(needsReview(d)).toBe(true);
    d.description = 'Custom text';
    d.edited = true;
    pickSeedTitle(d, film);
    expect(d.description).toBe('Custom text');
    expect(needsReview(d)).toBe(false);
  });

  it('matches unique animation titles across writing systems, type, year and MAL references', () => {
    const show = { ...film, kind: 'tv' as const, title: 'Hikari', englishTitle: 'Light', originalTitle: '光', malId: 99 };
    for (const q of ['Hikari', 'light', '光', 'mal:99', 'https://myanimelist.net/anime/99/Example']) {
      expect(matchReleaseTitle([show], q, 2011, 'tv')).toBe(show);
    }
    expect(matchReleaseTitle([show], 'Light', 2010)).toBeUndefined();
    expect(matchReleaseTitle([show], 'Light', null, 'movie')).toBeUndefined();
    expect(matchReleaseTitle([show, { ...show, id: 22 }], 'Light', null)).toBeUndefined();
    expect(matchReleaseTitle([show], 'Light 2', null)).toBeUndefined();
    expect(draft('Film - 2020 [1080p].mkv').kind).toBe('movie');
  });

  it('leaves later AniList seasons for review unless the search names the season', () => {
    const show = { ...film, kind: 'tv' as const, title: 'Light', malId: 99 };
    const second = { ...show, id: 22, title: 'Light Season 2' };
    const d = draft('Light.S02E05.1080p.mkv');
    suggestSeedTitle(d, [show], 'anilist');
    expect(d.title).toBeUndefined();
    expect(d.poster).toBe(false);
    expect(needsReview(d)).toBe(true);
    d.query = 'Light Season 2';
    suggestSeedTitle(d, [show, second], 'anilist');
    expect(d.title?.id).toBe(22);
    expect(matchReleaseTitle([show], 'mal:99', null, 'tv', 'anilist', 2)).toBe(show);
    expect(matchReleaseTitle([show], 'Light', null, 'tv', 'anilist', 1)).toBe(show);
    for (const provider of ['tmdb', 'tvmaze'] as const) {
      expect(matchReleaseTitle([show], 'Light', null, 'tv', provider, 2)).toBe(show);
    }
  });

  it.each([
    ['Movie Title - 1080p.mkv', null, 'movie'], ['Movie Title - 2160p.mkv', null, 'movie'],
    ['Show - 05 1080p.mkv', 5, 'tv'], ['Show - 05v2 [1080p].mkv', 5, 'tv'],
  ])('does not read a resolution as an episode in %s', (name, episode, kind) => {
    const d = draft(name);
    expect(d.release.episode).toBe(episode);
    expect(d.kind).toBe(kind);
  });

  it.each(['anilist', 'tvmaze'] as const)('matches episodes once on %s and keeps provider IDs out of TMDB', async provider => {
    const name = '[Group] Light - 03v2 [1080p] [123ABC].mkv';
    const item = preview(name);
    const show = { ...film, kind: 'tv', title: 'Hikari', englishTitle: 'Light' };
    const fetch = vi.fn(async (url: string, init: RequestInit) => {
      if (url === '/api/animation/search') {
        expect(JSON.parse(String(init.body))).toEqual({ source: provider, q: 'Light' });
        return Response.json([show]);
      }
      expect(url).toBe('/api/torrents');
      const data = init.body as FormData;
      expect(data.get('description')).toContain('Hikari (2011)');
      expect(data.get('name')).toBe(name);
      expect(data.has('tmdbId')).toBe(false);
      expect(data.has('tmdbPosterKind')).toBe(false);
      expect(data.get('animationPoster')).toBe(provider + ':21');
      return Response.json({ data: { infoHash: item.hash, isApproved: true } });
    });
    vi.stubGlobal('fetch', fetch);
    const client = new SeedClient('cross-seed', source, 10);
    const first = draft(name);
    expect(first.kind).toBe('tv');
    expect(first.release).toMatchObject({ title: 'Light', episode: 3, group: 'Group' });
    await client.enrich(first, signal, provider);
    const next = draft('[Group] Light - 04 [1080p].mkv');
    next.edited = true;
    next.description = 'Handwritten';
    await client.enrich(next, signal, provider);
    expect(next.description).toBe('Handwritten');
    expect(fetch).toHaveBeenCalledOnce();
    expect(first.description).toContain('Épisode 3');
    expect(first.description).toContain('Une île (img)test(/img)');
    expect(first.poster).toBe(true);
    await client.publish({ input: { name, read: async () => file(name) }, draft: first, preview: item, status: 'missing' },
      '', [], signal, () => {});
    expect(fetch).toHaveBeenCalledTimes(2);
  });

  it('groups TMDB lookups and sends the reviewed draft with the torrent', async () => {
    const name = 'Echos.2011.1080p.mkv';
    const item = preview(name);
    const fetch = vi.fn(async (url: string, init: RequestInit) => {
      if (url.startsWith('/api/tmdb/')) return Response.json([film]);
      if (url.endsWith('matches')) return Response.json([]);
      const data = init.body as FormData;
      expect(data.get('description')).toBe('Saved review');
      expect(data.get('name')).toBe('Edited title');
      expect(data.get('tmdbId')).toBe('21');
      expect(data.get('tmdbPosterKind')).toBe('movie');
      expect(data.get('categoryId')).toBe('custom');
      return Response.json({ data: { infoHash: item.hash, isApproved: false, posterFailed: true } });
    });
    vi.stubGlobal('fetch', fetch);
    const client = new SeedClient('cross-seed', source, 10);
    const [row] = await client.scan([{ name, read: async () => file(name) }], signal);
    expect(fetch).toHaveBeenCalledOnce();
    row!.draft = draft(name);
    await client.enrich(row!.draft, signal);
    await client.enrich(draft(name), signal);
    expect(fetch).toHaveBeenCalledTimes(2);
    Object.assign(row!.draft, { name: 'Edited title', description: 'Saved review', categoryId: 'custom' });
    await client.publish(row!, '', [], signal, () => {});
    expect(row).toMatchObject({ status: 'pending', posterFailed: true });
  });
});

describe('qBittorrent 5 handoff', () => {
  const item = preview('demo.bin');
  it.each([
    { state: 'uploading', trackers: ['https://old.example/a'], expected: 'stop-first' },
    { state: 'stoppedUP', trackers: ['https://unknown.example/a'], expected: 'manual' },
    { state: 'stoppedUP', trackers: ['https://old.example/a', 'https://other.example/a'], expected: 'manual' },
    { state: 'stoppedUP', trackers: ['https://old.example/a'], expected: 'check-files' },
  ])('does not edit ambiguous or unsafe tasks %o', async ({state, trackers, expected}) => {
    const calls: string[] = [];
    vi.stubGlobal('fetch', async (url: string) => {
      const path = new URL(url).pathname.replace('/api/v2/', '');
      if (path === 'auth/login') return new Response('Ok.', {headers: {'Set-Cookie':'SID=test'}});
      if (path === 'app/version') return new Response('v5.1.0');
      if (path === 'torrents/info') return Response.json([{hash:item.original,progress:1,save_path:'/data',state}]);
      if (path === 'torrents/trackers') return Response.json(trackers.map(url => ({tier:0,url})));
      if (path === 'torrents/files') return Response.json([{name:item.name,size:10,progress:0.5}]);
      calls.push(path);
      return new Response('Ok.');
    });
    const qb = await connectQbit('https://seedbox.example', 'member', 'test');
    const result = await qb.inspect(item,item.original,item.torrent,'https://old.example','https://new.example/announce');
    expect(result.action).toBe(expected);
    expect(calls).toEqual([]);
  });

  function mock(options: { existing?: boolean; incomplete?: boolean; renamed?: boolean } = {}) {
    const actions: string[] = [];
    vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
      const path = new URL(url).pathname.replace('/api/v2/', '');
      if (path === 'auth/login') {
        return new Response(null, { status: 204, headers: { 'Set-Cookie': 'QBT_SID_8080=test; HttpOnly' } });
      }
      expect(new Headers(init.headers).get('cookie')).toBe('QBT_SID_8080=test');
      if (path === 'app/version') return new Response('v5.2.0');
      if (path === 'torrents/info') {
        const original = { hash: item.original, progress: 1, save_path: '/library', state: 'uploading' };
        const target = { ...original, hash: item.hash };
        return Response.json(options.existing || actions.length ? [original, target] : [original]);
      }
      if (path === 'torrents/files') return Response.json([{
        name: options.renamed ? 'renamed.bin' : item.name, size: 10, progress: options.incomplete ? 0.3 : 1,
      }]);
      actions.push(path);
      if (path === 'torrents/add') {
        const data = init.body as FormData;
        expect(data.get('savepath')).toBe('/library');
        expect(data.get('stopped')).toBe('true');
        expect(data.get('seedMode')).toBe('false');
        expect(data.get('autoTMM')).toBe('false');
        expect(data.get('skip_checking')).toBe('false');
        expect(data.get('torrents')).toBeInstanceOf(Blob);
      }
      if (path === 'torrents/recheck') expect((init.body as URLSearchParams).get('hashes')).toBe(item.hash);
      return new Response('Ok.');
    });
    return actions;
  }

  it.each([
    { scenario: 'already present', existing: true, downloads: 0, injection: 'already-present' },
    { scenario: 'added during download', existing: false, downloads: 1, injection: 'already-present' },
    { scenario: 'awaiting approval', existing: false, downloads: 0, injection: 'pending-approval' },
    { scenario: 'new target', existing: false, downloads: 1, injection: 'recheck-requested' },
  ])('handles a cross-seed target: $scenario', async ({ scenario, existing, downloads, injection }) => {
    const dir = await mkdtemp(join(tmpdir(), 'trackarr-cross-seed-'));
    const report = vi.spyOn(console, 'log').mockImplementation(() => {});
    const options = { existing };
    const actions = mock(options);
    const requests: string[] = [];
    const rest = {
      async request(path: string) {
        requests.push(path);
        if (path === '/api/v1/import/matches') {
          return Response.json({ data: [{ hash: item.hash, approved: scenario !== 'awaiting approval' }] });
        }
        if (scenario === 'added during download') options.existing = true;
        return new Response(new Uint8Array(item.torrent));
      },
    };
    try {
      vi.stubEnv('QBITTORRENT_URL', 'http://localhost:8080');
      vi.stubEnv('QBITTORRENT_USERNAME', 'member');
      vi.stubEnv('QBITTORRENT_PASSWORD', 'test');
      await writeFile(join(dir, 'demo.torrent'), file(item.name));
      await runSeeds({
        connection: { base: 'https://new.example', rest }, source, budget: 10, mode: 'cross-seed',
        path: dir, tags: [], categories, lang: 'en', tmdb: false, qbittorrent: true,
        catalogOnly: false, dryRun: false, onlyMatches: true, yes: false,
      });
      expect(requests).toEqual(['/api/v1/import/matches', ...(downloads ? ['/api/v1/import/torrents/' + item.hash] : [])]);
      expect(JSON.parse(report.mock.calls[0]![0])).toMatchObject({ target: item.hash, injection });
      expect(actions).toEqual(injection === 'recheck-requested'
        ? ['torrents/add', 'torrents/recheck', 'auth/logout'] : ['auth/logout']);
    } finally {
      report.mockRestore();
      vi.unstubAllEnvs();
      await rm(dir, { recursive: true, force: true });
    }
  });

  it('adds stopped at the original location and requests a recheck of only the new hash', async () => {
    const actions = mock();
    const qb = await connectQbit('http://127.0.0.1:8080', 'member', 'test');
    expect(await qb.add(item, item.hash, item.torrent)).toBe('recheck-requested');
    await qb.close();
    expect(actions).toEqual(['torrents/add', 'torrents/recheck', 'auth/logout']);
  });

  it.each([{ incomplete: true }, { renamed: true }])('refuses unsafe layouts %o', async options => {
    const actions = mock(options);
    const qb = await connectQbit('https://seedbox.example', 'member', 'test');
    await expect(qb.add(item, item.hash, item.torrent)).rejects.toThrow();
    expect(actions).toEqual([]);
  });

  it.each([false, true])('accepts a complete task whether the client lists padding files or not: %s', async listed => {
    const info = { name: 'pack', private: 1, files: [
      { path: ['a.bin'], length: 3 }, { path: ['.pad', '5'], length: 5, attr: 'p' }, { path: ['b.bin'], length: 7 }] };
    const files = [{ name: 'pack/a.bin', size: 3, progress: 1 }, { name: 'pack/b.bin', size: 7, progress: 1 },
      ...(listed ? [{ name: 'pack/.pad/5', size: 5, progress: 0 }] : [])];
    vi.stubGlobal('fetch', async (url: string) => {
      const path = new URL(url).pathname.replace('/api/v2/', '');
      if (path === 'auth/login') return new Response('Ok.', {headers: {'Set-Cookie':'SID=test'}});
      if (path === 'app/version') return new Response('v5.1.0');
      if (path === 'torrents/info') return Response.json([{hash:item.original,progress:1,save_path:'/data',state:'stoppedUP'}]);
      return Response.json(files);
    });
    const qb = await connectQbit('https://seedbox.example', 'member', 'test');
    const pack = { ...item, name: 'pack' };
    await qb.completed(pack, bencode.encode({ info }), '/data');
    files.shift();
    await expect(qb.completed(pack, bencode.encode({ info }), '/data')).rejects.toThrow('Missing files');
  });

  it('leaves existing targets untouched and never sends credentials over remote plain HTTP', async () => {
    const actions = mock({ existing: true });
    await expect(connectQbit('http://remote.example', 'member', 'test')).rejects.toThrow('HTTPS');
    const qb = await connectQbit('http://localhost:8080', 'member', 'test');
    expect(await qb.add(item, item.hash, item.torrent)).toBe('already-present');
    expect(actions).toEqual([]);
  });

  it('requests the recheck before editing a tracker, so an interrupted run never skips it', async () => {
    const actions: string[] = [];
    vi.stubGlobal('fetch', async (url: string) => {
      const path = new URL(url).pathname.replace('/api/v2/', '');
      if (path === 'auth/login') return new Response('Ok.', {headers: {'Set-Cookie':'SID=test'}});
      if (path === 'app/version') return new Response('v5.1.0');
      actions.push(path);
      if (path === 'torrents/editTracker') return new Response('', {status: 500});
      return new Response('Ok.');
    });
    const qb = await connectQbit('http://127.0.0.1:8080', 'member', 'test');
    await expect(qb.replace(item.original, 'https://old.example/a', 'https://new.example/a')).rejects.toThrow('500');
    expect(actions).toEqual(['torrents/recheck', 'torrents/editTracker']);
  });
});
