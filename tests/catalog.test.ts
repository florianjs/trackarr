import { describe, expect, it, vi } from 'vitest';
import { missingCategories } from '../server/db/defaultCategories';
import { catalogPresetsSchema, torrentQuerySchema } from '../server/utils/schemas';
import { rankCatalog, sharedRanking, usesLiveStats } from '../server/utils/catalogRanking';
import { listPage, pageWindow } from '../shared/utils/listPages';

describe('catalogue', () => {
  it('ranks across batch and page boundaries using live counters, with stable ties', async () => {
    const hashes = Array.from({ length: 520 }, (_, i) => ({ infoHash: String(i) }));
    const load = async (keys: string[]) => new Map(keys.map(hash => [hash, {
      seeders: Number(hash) % 3, leechers: Number(hash) % 2, completed: Number(hash),
    }]));
    const query = torrentQuerySchema.parse({
      sortBy: 'completed', minSeeders: '1', maxLeechers: '0', minCompleted: '500', limit: '2', page: '2',
    });
    const results = await rankCatalog(hashes, query, load);
    expect(results.total).toBe(7);
    expect([...results.stats.keys()]).toEqual(['512', '508']);
    const tied = await rankCatalog(hashes, { ...query, sortBy: 'seeders', order: 'asc', page: 1 }, load);
    expect([...tied.stats.keys()]).toEqual(['502', '508']);
    expect(usesLiveStats(torrentQuerySchema.parse({ maxSeeders: '0' }))).toBe(true);
    expect(usesLiveStats(torrentQuerySchema.parse({ minSize: '0.5' }))).toBe(false);
  });

  it('fetches completed counts only for the selected page and keeps stable swarm ties', async () => {
    const rows = Array.from({ length: 6200 }, (_, i) => ({ infoHash: String(i) }));
    const swarm = vi.fn(async (keys: string[]) => new Map(keys.map(hash => [hash, {
      seeders: Number(hash) % 900, leechers: 1,
    }])));
    const full = vi.fn(async (keys: string[]) => new Map(keys.map(hash => [hash, {
      seeders: 0, leechers: 0, completed: Number(hash),
    }])));
    const q = torrentQuerySchema.parse({ sortBy: 'seeders', minLeechers: '1', limit: 3, page: 2 });
    const result = await rankCatalog(rows, q, full, swarm);
    expect(result.total).toBe(rows.length);
    expect([...result.stats.keys()]).toEqual(['3599', '4499', '5399']);
    expect(result.stats.get('3599')).toEqual({ seeders: 899, leechers: 1, completed: 3599 });
    expect(full).toHaveBeenCalledExactlyOnceWith(['3599', '4499', '5399']);
    expect(swarm).toHaveBeenCalledTimes(4);

    const ordered = await rankCatalog(rows, { ...q, sortBy: 'uploaded' }, full, swarm);
    expect([...ordered.stats.keys()]).toEqual(['3', '4', '5']);
    expect(ordered.total).toBe(rows.length);

    swarm.mockClear();
    const filtered = await rankCatalog(rows, { ...q, minLeechers: 0, maxCompleted: 4 }, full, swarm);
    expect([...filtered.stats.keys()]).toEqual(['3', '4']);
    expect(filtered.total).toBe(5);
    expect(swarm).not.toHaveBeenCalled();
    expect(full).toHaveBeenLastCalledWith(expect.any(Array), { scanSize: rows.length });
  });

  it('shares simultaneous rankings only within one visibility scope and filter set', async () => {
    const q = torrentQuerySchema.parse({ sortBy: 'leechers' });
    const load = vi.fn(async () => ({ total: 0, rows: 0, stats: new Map() }));
    await Promise.all(Array.from({ length: 16 }, () => sharedRanking(q, [], false, load)));
    expect(load).toHaveBeenCalledTimes(1);
    await sharedRanking(q, [], true, load);
    await sharedRanking(q, ['other'], false, load);
    await sharedRanking({ ...q, page: 2 }, [], false, load);
    await sharedRanking({ ...q, maxAge: 1 }, [], false, load);
    await sharedRanking({ ...q, maxAge: 1 }, [], false, load);
    expect(load).toHaveBeenCalledTimes(6);
  });

  it('recomputes the live total after moderation and retries failed rankings', async () => {
    const q = torrentQuerySchema.parse({ sortBy: 'seeders' });
    const rank = (total: number) => sharedRanking(q, [], false, async () => ({ total, rows: total, stats: new Map() }));
    expect((await rank(1)).total).toBe(1);
    expect((await rank(0)).total).toBe(0);
    await expect(sharedRanking(q, [], false, async () => { throw new Error('offline'); }))
      .rejects.toThrow('offline');
    expect((await rank(2)).total).toBe(2);
  });

  it('validates presets and excludes arbitrary route parameters', () => {
    expect(catalogPresetsSchema.parse([{ name: ' HD ', query: { maxAge: 1, page: 2, sort: 'name:desc' } }]))
      .toEqual([{ name: 'HD', query: { maxAge: '1', sort: 'name:desc' } }]);
    expect(catalogPresetsSchema.safeParse([{ name: 'bad', query: { minSeeders: -1 } }]).success).toBe(false);
    expect(torrentQuerySchema.safeParse({ maxSize: 'Infinity' }).success).toBe(false);
  });

  it('fills only existing roots, including aliases, without duplicating defaults', () => {
    const defaults = missingCategories([]);
    expect(defaults.filter(c => c.parentId).length).toBeGreaterThan(50);
    expect(missingCategories(defaults)).toEqual([]);
    const roots = [{ name: 'TV Series', id: 'existing', slug: 'series', parentId: null, newznabId: null }];
    const added = missingCategories(roots);
    expect(added.length).toBeGreaterThan(5);
    expect(added.every(c => c.parentId === 'existing')).toBe(true);
    expect(missingCategories([...roots, ...added])).toEqual([]);
  });

  it('bounds pagination and keeps the first and last pages reachable', () => {
    expect(listPage('-2', 12).offset).toBe(0);
    expect(listPage('2', 12).pagination(18)).toEqual({ page: 2, pages: 2, total: 18, limit: 12 });
    expect(pageWindow(10, 1000)).toEqual([1, null, 9, 10, 11, null, 1000]);
  });
});
