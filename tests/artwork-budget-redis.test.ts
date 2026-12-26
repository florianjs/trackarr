import { randomUUID } from 'node:crypto';
import Redis from 'ioredis';
import { describe, expect, it, vi } from 'vitest';

vi.mock('../server/db', () => ({ db: {}, schema: {} }));
vi.mock('../server/utils/settings', () => ({ SETTINGS_KEYS: {} }));
vi.mock('../server/utils/panic', () => ({ PANIC_LOCK_ID: 1 }));
vi.mock('../server/utils/artworkHold', () => ({}));
vi.mock('../server/utils/poster', () => ({}));
vi.mock('../server/utils/tmdb', () => ({
  tmdbEnabled: vi.fn(),
  findTmdbTitle: vi.fn(),
  downloadTmdbPoster: vi.fn(),
  downloadTmdbBackdrop: vi.fn(),
}));

const redisUrl = process.env.ARTWORK_TEST_REDIS_URL;

describe.skipIf(!redisUrl)('artwork budget against Redis', () => {
  it('charges only distinct releases while the current worker owns the lease', async () => {
    const redis = new Redis(redisUrl!, {
      password: process.env.ARTWORK_TEST_REDIS_PASSWORD,
      keyPrefix: `test:artwork-budget:${randomUUID()}:`,
      lazyConnect: true,
      connectTimeout: 5_000,
      commandTimeout: 5_000,
      maxRetriesPerRequest: 0,
      retryStrategy: () => null,
    });
    const now = Date.UTC(2026, 0, 1, 0, 20);
    const clock = vi.spyOn(Date, 'now').mockReturnValue(now);
    const budget = `artwork:enrichment:hour:${Math.floor(now / 3_600_000)}`;
    const keys = [budget, ...['first', 'second', 'third'].map(id => `${budget}:release:${id}`)];
    vi.doMock('../server/redis/client', () => ({ redis }));
    try {
      await redis.connect();
      const { ARTWORK_ENRICHMENT_JOB_KEY, consumeArtworkBudget } = await import('../server/utils/artworkEnrichment');
      keys.push(ARTWORK_ENRICHMENT_JOB_KEY);
      const lease = { token: 'current-worker' };
      await redis.set(ARTWORK_ENRICHMENT_JOB_KEY, lease.token, 'PX', 55_000);

      expect(await consumeArtworkBudget(2, 'first', { token: 'previous-worker' })).toBe('lease_lost');
      expect(await redis.get(budget)).toBeNull();
      expect(await consumeArtworkBudget(2, 'first', lease)).toBe('reserved');
      expect(await consumeArtworkBudget(2, 'first', lease)).toBe('already_reserved');
      expect(await redis.get(budget)).toBe('1');
      expect(await consumeArtworkBudget(2, 'second', lease)).toBe('reserved');
      expect(await consumeArtworkBudget(2, 'third', lease)).toBe('exhausted');
      expect(await redis.get(budget)).toBe('2');
      expect(await redis.pttl(`${budget}:release:first`)).toBeGreaterThan(0);
    } finally {
      clock.mockRestore();
      try {
        if (redis.status === 'ready') await redis.del(...keys);
      } finally {
        redis.disconnect();
        vi.doUnmock('../server/redis/client');
        vi.resetModules();
      }
    }
  });
});
