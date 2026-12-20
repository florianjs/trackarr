import { describe, expect, it } from 'vitest';
import { missingCategories } from '../server/db/defaultCategories';
import { catalogPresetsSchema, torrentQuerySchema } from '../server/utils/schemas';
import { rankCatalog, usesLiveStats } from '../server/utils/catalogRanking';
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
