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

async function withRedis(run: (redis: Redis, keys: string[]) => Promise<void>) {
  const redis = new Redis(redisUrl!, {
    password: process.env.ARTWORK_TEST_REDIS_PASSWORD,
    keyPrefix: `test:artwork:${randomUUID()}:`,
    lazyConnect: true,
    connectTimeout: 5_000,
    commandTimeout: 5_000,
    maxRetriesPerRequest: 0,
    retryStrategy: () => null,
  });
  const keys: string[] = [];
  vi.doMock('../server/redis/client', () => ({ redis }));
  try {
    await redis.connect();
    await run(redis, keys);
  } finally {
    try {
      if (redis.status === 'ready' && keys.length) await redis.del(...keys);
    } finally {
      redis.disconnect();
      vi.doUnmock('../server/redis/client');
      vi.resetModules();
    }
  }
}

describe.skipIf(!redisUrl)('artwork coordination against Redis', () => {
  it('retains the longer cooldown when overlapping requests receive different Retry-After values', () => withRedis(async (redis, keys) => {
    const { requestArtworkFromProvider } = await import('../server/utils/artworkEnrichment');
    const provider = 'test-provider';
    const cooldown = `artwork:provider:${provider}:retry-after`;
    keys.push(cooldown, `artwork:provider:${provider}:next`);
    const firstStarted = Promise.withResolvers<void>();
    const secondStarted = Promise.withResolvers<void>();
    const firstResponse = Promise.withResolvers<never>();
    const secondResponse = Promise.withResolvers<never>();

    const first = requestArtworkFromProvider(() => {
      firstStarted.resolve();
      return firstResponse.promise;
    }, provider).catch(error => error);
    await firstStarted.promise;
    const second = requestArtworkFromProvider(() => {
      secondStarted.resolve();
      return secondResponse.promise;
    }, provider).catch(error => error);
    await secondStarted.promise;

    firstResponse.reject({ statusCode: 429, data: { retryAfterSeconds: 90 } });
    await expect(first).resolves.toMatchObject({ statusCode: 429 });
    secondResponse.reject({ statusCode: 429, data: { retryAfterSeconds: 3 } });
    await expect(second).resolves.toMatchObject({ statusCode: 429 });
    expect(await redis.pttl(cooldown)).toBeGreaterThan(30_000);
  }));
});
