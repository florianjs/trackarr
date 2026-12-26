import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PgDialect } from 'drizzle-orm/pg-core';
import type { SQL } from 'drizzle-orm';
import { sortSaved, watchSeenSchema, watchTargetSchema, watchlistQuerySchema, WATCHLIST_LIMIT } from '../shared/utils/watchlist';

const day = (n: number) => new Date(Date.UTC(2026, 0, n));
const rows = [
  { infoHash: 'a', name: 'Beta', size: 3, uploader: 'zoe', createdAt: day(1), savedAt: day(9) },
  { infoHash: 'b', name: 'alpha', size: 1, uploader: null, createdAt: day(3), savedAt: day(8) },
  { infoHash: 'c', name: 'Gamma', size: 2, uploader: 'adam', createdAt: day(2), savedAt: day(10) },
];
const stats = new Map([['b', { seeders: 5, leechers: 0, completed: 1 }]]);
const order = (sort: string) => sortSaved(rows, sort, stats).map((row) => row.infoHash).join('');

describe('watchlist order and validation', () => {
  it('sorts by every column of the table, and by save date by default', () => {
    expect(order(watchlistQuerySchema.parse({}).sort)).toBe('cab');
    expect(order('name:asc')).toBe('bac');
    expect(order('uploader:asc')).toBe('bca');
    expect(order('size:desc')).toBe('acb');
    expect(order('uploaded:asc')).toBe('acb');
    // Missing stats count as zero, ties stay stable between pages
    expect(order('seeders:desc')).toBe('bac');
  });

  it('refuses unknown sorts, targets and dates', () => {
    expect(watchlistQuerySchema.safeParse({ sort: 'passkey:asc' }).success).toBe(false);
    expect(watchTargetSchema.safeParse({ targetType: 'torrent', targetId: 'x' }).success).toBe(false);
    expect(watchTargetSchema.safeParse({ targetType: 'forum', targetId: 'x' }).success).toBe(false);
    expect(watchTargetSchema.parse({ targetType: 'torrent', targetId: 'A'.repeat(40) }).targetId).toBe('a'.repeat(40));
    expect(watchSeenSchema.safeParse({ types: ['torrent'], at: 'yesterday' }).success).toBe(false);
    expect(watchSeenSchema.safeParse({ types: [], at: day(1).toISOString() }).success).toBe(false);
  });
});

// Rows returned by each successive query, and what the handlers wrote
const db = vi.hoisted(() => ({ results: [] as unknown[][], where: [] as unknown[], inserted: [] as unknown[], set: [] as unknown[] }));
vi.mock('../server/db', async () => {
  const schema = await import('../server/db/schema');
  const chain = () => {
    const query: Record<string, unknown> = {};
    for (const step of ['from', 'leftJoin', 'innerJoin', 'limit', 'orderBy', 'groupBy', 'onConflictDoNothing', 'returning']) query[step] = () => query;
    query.where = (value: unknown) => { db.where.push(value); return query; };
    query.values = (value: unknown) => { db.inserted.push(value); return query; };
    query.set = (value: unknown) => { db.set.push(value); return query; };
    query.then = (done: (rows: unknown[]) => unknown, fail: () => unknown) => Promise.resolve(db.results.shift() ?? []).then(done, fail);
    return query;
  };
  return { schema, db: { select: chain, insert: chain, update: chain, delete: chain } };
});
vi.mock('../server/utils/settings', () => ({
  SETTINGS_KEYS: { WATCHLIST_ENABLED: 'watchlist_enabled' },
  getSettingFresh: vi.fn(async () => null as string | null),
}));
vi.mock('../server/redis/cache', () => ({ getStatsMany: vi.fn() }));
vi.mock('../server/utils/releaseVersions', () => ({ versionCounts: vi.fn() }));
vi.mock('../server/utils/catalogPage', () => ({ catalogPage: vi.fn() }));
vi.mock('../server/utils/rssFeed', () => ({}));
vi.mock('../server/utils/feedAuth', () => ({ requireFeedAccess: async () => 'alice' }));
vi.mock('../server/utils/rateLimit', () => ({ rateLimit: vi.fn(), RATE_LIMITS: {} }));

const sqlOf = (index: number) => new PgDialect().sqlToQuery(db.where[index] as SQL);
let body: unknown;
async function call(path: string) {
  const { default: handler } = await import(path);
  return handler({} as never);
}

describe('watchlist endpoints', () => {
  beforeEach(() => {
    vi.resetModules();
    db.results = []; db.where = []; db.inserted = []; db.set = [];
    vi.stubGlobal('defineEventHandler', (handler: unknown) => handler);
    vi.stubGlobal('requireAuthSession', async () => ({ user: { id: 'alice' } }));
    vi.stubGlobal('readBody', async () => body);
    vi.stubGlobal('getRouterParam', () => 'row-of-bob');
    vi.stubGlobal('setHeader', () => {});
    vi.stubGlobal('createError', (error: object) => Object.assign(new Error(), error));
  });
  afterEach(() => vi.unstubAllGlobals());

  it.each(['watchlist/index.get', 'watchlist/ids.get', 'watchlist/index.post', 'watchlist/[id].delete',
    'watchlist/seen.post', 'rss/watchlist.get'])('blocks %s before touching member data when paused', async path => {
    const { getSettingFresh } = await import('../server/utils/settings');
    vi.mocked(getSettingFresh).mockResolvedValueOnce('false');
    await expect(call('../server/api/' + path)).rejects.toMatchObject({ statusCode: 404 });
    expect(db.where).toEqual([]);
  });

  it('saves a visible torrent once', async () => {
    body = { targetType: 'torrent', targetId: 'a'.repeat(40) };
    db.results = [[{ id: 't1' }], [], [{ count: 3 }], [{ id: 'w1' }]];
    expect(await call('../server/api/watchlist/index.post')).toEqual({ id: 'w1' });
    expect(db.inserted).toEqual([expect.objectContaining({ userId: 'alice', torrentId: 't1' })]);
    // Someone else's pending torrent answers like a missing one
    expect(sqlOf(0).sql).toContain('"is_approved"');
    expect(sqlOf(0).params).toContain('alice');

    db.results = [[{ id: 't1' }], [{ id: 'w1' }]];
    expect(await call('../server/api/watchlist/index.post')).toEqual({ id: 'w1' });
    expect(db.inserted).toHaveLength(1);
  });

  it('refuses missing torrents, private profiles, oneself and a full list', async () => {
    const add = () => call('../server/api/watchlist/index.post');
    body = { targetType: 'torrent', targetId: 'a'.repeat(40) };
    await expect(add()).rejects.toMatchObject({ statusCode: 404 });
    db.results = [[{ id: 't1' }], [], [{ count: WATCHLIST_LIMIT }]];
    await expect(add()).rejects.toMatchObject({ statusCode: 409 });
    body = { targetType: 'uploader', targetId: 'bob' };
    db.results = [[{ id: 'bob', hidden: true }]];
    await expect(add()).rejects.toMatchObject({ statusCode: 403 });
    body = { targetType: 'uploader', targetId: 'alice' };
    await expect(add()).rejects.toMatchObject({ statusCode: 400 });
    expect(db.inserted).toEqual([]);
  });

  it('only deletes and marks rows of the signed-in member', async () => {
    await call('../server/api/watchlist/[id].delete');
    expect(sqlOf(0).sql).toBe('("watchlist"."id" = $1 and "watchlist"."user_id" = $2)');
    expect(sqlOf(0).params).toEqual(['row-of-bob', 'alice']);

    // A date in the future would hide uploads not published yet
    body = { types: ['uploader'], at: '2999-01-01T00:00:00.000Z' };
    await call('../server/api/watchlist/seen.post');
    expect((db.set[0] as { lastViewedAt: Date }).lastViewedAt.getTime()).toBeLessThanOrEqual(Date.now());
    expect(sqlOf(1).params).toContain('alice');
    expect(sqlOf(1).sql).toContain('"uploader_id" is not null');
    expect(sqlOf(1).sql).not.toContain('"torrent_id" is not null');
  });
});
