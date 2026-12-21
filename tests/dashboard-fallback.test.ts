import { expect, it, vi } from 'vitest';

vi.mock('../server/db', async () => {
  const schema = await import('../server/db/schema');
  const account = {
    from: () => account, where: () => account, limit: () => account,
    prepare: () => ({ execute: async () => [{ uploaded: 12, downloaded: 34, hnr: 2 }] }),
  };
  const list = { findMany: () => ({ prepare: () => ({ execute: async () => [] }) }) };
  const query = { torrents: list, bounties: list, forumTopics: list };
  return { db: { select: () => account, query }, schema };
});
vi.mock('../server/redis/cache', () => ({ getStatsMany: async () => new Map() }));
vi.mock('../server/redis/userActivity', () => ({ getUserActivity: async () => ({ seeding: 1, leeching: 0 }) }));
vi.mock('../server/utils/settings', () => ({
  getAppearance: async () => ({ home: {} }),
  getBonusSettings: async () => ({ enabled: false }),
  getWelcomeMessage: async () => '',
}));
vi.mock('../server/utils/homePosters', () => ({
  homePosters: async () => { throw new Error('poster query unavailable'); },
}));

it('preserves member balances and HnR when the optional poster query fails', async () => {
  vi.stubGlobal('defineEventHandler', handler => handler);
  vi.stubGlobal('requireAuthSession', async () => ({ user: { id: 'alice' } }));
  vi.stubGlobal('getQuery', () => ({ home: '1' }));
  try {
    const { default: dashboard } = await import('../server/api/dashboard.get');
    const page = await dashboard({} as never);
    expect(page.posters).toBeUndefined();
    expect(page.account).toMatchObject({ uploaded: 12, downloaded: 34, hnr: 2 });
  } finally {
    vi.unstubAllGlobals();
  }
});
