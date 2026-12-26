import { PgDialect } from 'drizzle-orm/pg-core';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_APPEARANCE, homeSections } from '../shared/utils/appearance';
import { onlineMembers, recordPresence } from '../server/utils/onlineMembers';

const { settings, range, transaction, rows } = vi.hoisted(() => ({
  settings: vi.fn(),
  range: vi.fn(),
  transaction: {
    zremrangebyscore: vi.fn().mockReturnThis(),
    zadd: vi.fn().mockReturnThis(),
    expire: vi.fn().mockReturnThis(),
    exec: vi.fn(),
  },
  rows: vi.fn(),
}));
vi.mock('../server/utils/pagePresence', () => ({ customPresenceEnabled: vi.fn(async () => false) }));
vi.mock('../server/utils/settings', () => ({
  getAppearance: settings,
  getSettingFresh: async () => JSON.stringify(await settings()),
  SETTINGS_KEYS: { APPEARANCE: 'appearance' },
}));
vi.mock('../server/redis/client', () => ({ redis: { multi: () => transaction, zrange: range } }));
vi.mock('../server/db', async () => {
  const schema = await import('../server/db/schema');
  return {
    schema,
    db: { select: () => ({ from: () => ({ leftJoin: () => ({ where: rows }), where: () => ({}) }) }) },
  };
});

const published = { home: { ...DEFAULT_APPEARANCE.home, sections: [
  { id: 'online', visible: true, options: { count: 5 } },
] } };

describe('online members', () => {
  afterEach(() => {
    vi.clearAllMocks();
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it('only uses presence when the block has been published', async () => {
    for (const home of [DEFAULT_APPEARANCE.home, { ...DEFAULT_APPEARANCE.home,
      sections: [{ id: 'forum' as const, visible: true }] }]) {
      expect(homeSections(home).find(row => row.id === 'online')?.visible).toBe(false);
      settings.mockResolvedValue({ home });
      await recordPresence('a');
      expect(await onlineMembers('a')).toEqual([]);
    }
    expect(transaction.exec).not.toHaveBeenCalled();
    expect(range).not.toHaveBeenCalled();
  });

  it('records site presence for a published custom block without opening the home endpoint', async () => {
    const { customPresenceEnabled } = await import('../server/utils/pagePresence');
    vi.mocked(customPresenceEnabled).mockResolvedValueOnce(true);
    settings.mockResolvedValue({ home: DEFAULT_APPEARANCE.home });
    await recordPresence('a');
    expect(transaction.exec).toHaveBeenCalledOnce();
    expect(await onlineMembers('a')).toEqual([]);
  });

  it('refreshes one entry per account and expires the set after two minutes', async () => {
    vi.useFakeTimers().setSystemTime(200_000);
    settings.mockResolvedValue(published);
    await recordPresence('a');
    expect(transaction.zremrangebyscore).toHaveBeenCalledWith('home:online', 0, 80_000);
    expect(transaction.zadd).toHaveBeenCalledWith('home:online', 200_000, 'a');
    expect(transaction.expire).toHaveBeenCalledWith('home:online', 120);
    expect(transaction.exec).toHaveBeenCalledOnce();
  });

  it('drops stale and filtered names before limiting, then sorts the visible links', async () => {
    vi.useFakeTimers().setSystemTime(200_000);
    settings.mockResolvedValue(published);
    range.mockResolvedValue(['old', '80000']);
    expect(await onlineMembers('a')).toEqual([]);
    expect(rows).not.toHaveBeenCalled();
    const ids = ['a', 'c', 'd', 'f', 'b', 'e', 'hidden'];
    range.mockResolvedValue(ids.flatMap((id, i) => [id, String(190000 + i)]));
    rows.mockResolvedValue(ids.slice(0, 6).map(id => ({ id, username: id.toUpperCase() })));
    expect((await onlineMembers('a')).map(member => member.username)).toEqual(['B', 'C', 'D', 'E', 'F']);
    expect(range).toHaveBeenCalledWith('home:online', -150, -1, 'WITHSCORES');
  });

  it('leaves out private profiles and members who hide when they were last seen', async () => {
    settings.mockResolvedValue(published);
    range.mockResolvedValue(['a', String(Date.now())]);
    rows.mockResolvedValue([]);
    await onlineMembers('b');
    const { sql } = new PgDialect().sqlToQuery(rows.mock.calls[0]![0]);
    expect(sql).toContain('"private_profile" = ');
    expect(sql).toMatch(/"profile_privacy"->>'lastSeen', 'members'\) = 'members'/);
  });

  it('requires a valid member session before reading presence', async () => {
    vi.stubGlobal('defineEventHandler', handler => handler);
    vi.stubGlobal('requireAuthSession', async () => { throw new Error('signed out'); });
    const { default: handler } = await import('../server/api/online.get');
    await expect(handler({} as never)).rejects.toThrow('signed out');
    expect(range).not.toHaveBeenCalled();
  });
});
