import { describe, expect, it } from 'vitest';
import { rankCatalog } from '../server/utils/catalogRanking';
import { torrentQuerySchema } from '../server/utils/schemas';
import { torrentMergeSchema } from '../shared/utils/bulk';
import { countVersions, matchRelease, type Release } from '../shared/utils/mediaVersions';

const a = 'a'.repeat(40), b = 'b'.repeat(40);

describe('merge request', () => {
  it('needs two different torrents, with the main one among them', () => {
    const parse = (infoHashes: string[], main = a) => torrentMergeSchema.safeParse({ action: 'merge', infoHashes, main }).success;
    expect(parse([a, b])).toBe(true);
    expect(parse([a, a])).toBe(false);
    expect(parse([a, b], 'c'.repeat(40))).toBe(false);
    expect(torrentMergeSchema.safeParse({ action: 'unmerge', infoHashes: [a] }).success).toBe(true);
  });
});

describe('versions of merged releases', () => {
  const row = (infoHash: string, name: string, mergeGroup: string | null, imdbId: string | null = null): Release =>
    ({ infoHash, name, mergeGroup, imdbId, tmdbId: null, tvdbId: null, category: { name: 'TV' } });

  it('trusts the merge over identifiers and episodes', () => {
    const rows = [row(a, 'Show S01', 'g', 'tt1'), row(b, 'Show S02', 'g', 'tt2'), row('c', 'Show S01', null, 'tt1')];
    expect(matchRelease(rows[0]!, rows[1]!)).toBe('exact');
    expect(matchRelease(rows[1]!, rows[2]!)).toBeUndefined();
    // Itself, the merged one and the one detected by its identifier
    expect(Object.fromEntries(countVersions(rows, rows))).toEqual({ [a]: 3, [b]: 2, c: 2 });
  });
});

describe('ranking by live counters', () => {
  const seeds: Record<string, number> = { main: 0, other: 9, alone: 4 };
  const load = async (hashes: string[]) =>
    new Map(hashes.map(hash => [hash, { seeders: seeds[hash]!, leechers: 0, completed: 0 }]));
  const candidates = [
    { infoHash: 'other', id: '2', group: '1' }, { infoHash: 'main', id: '1', group: '1' },
    { infoHash: 'alone', id: '3', group: null },
  ];
  const rank = async (query: object) => {
    const result = await rankCatalog(candidates, torrentQuerySchema.parse(query), load);
    return [result.total, result.rows, [...result.stats.keys()]];
  };

  it('keeps one row per group: the main one, or the one that passes the filter', async () => {
    expect(await rank({ sortBy: 'seeders' })).toEqual([3, 2, ['alone', 'main']]);
    expect(await rank({ sortBy: 'seeders', page: 2, limit: 1 })).toEqual([3, 2, ['main']]);
    expect(await rank({ sortBy: 'seeders', minSeeders: 1 })).toEqual([2, 2, ['other', 'alone']]);
  });

  it('falls back to the newest release, whatever the sort', async () => {
    const [old, recent] = [1, 2].map(day => ({ infoHash: 'v' + day, id: 'v' + day, group: 'gone', createdAt: new Date(2026, 0, day) }));
    const counters = async (hashes: string[]) => new Map(hashes.map(hash => [hash, { seeders: 5, leechers: 0, completed: 0 }]));
    for (const order of [[old!, recent!], [recent!, old!]]) {
      const result = await rankCatalog(order, torrentQuerySchema.parse({ sortBy: 'size', minSeeders: 1 }), counters);
      expect([...result.stats.keys()]).toEqual(['v2']);
    }
  });

  it('chooses and filters with the same counters', async () => {
    // The main release loses its last seeder between two reads
    let reads = 0;
    const swarms = async (hashes: string[]) => {
      const main = reads++ ? 0 : 1;
      return new Map(hashes.map(hash => [hash, { seeders: hash === 'main' ? main : 9, leechers: 0 }]));
    };
    const result = await rankCatalog(candidates.slice(0, 2), torrentQuerySchema.parse({ sortBy: 'seeders', minSeeders: 1 }), load, swarms);
    expect([result.total, result.rows, [...result.stats.keys()]]).toEqual([2, 1, ['main']]);
  });
});
