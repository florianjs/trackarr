import { randomUUID } from 'node:crypto';
import Redis from 'ioredis';
import { expect, it, vi } from 'vitest';

const redisUrl = process.env.ARTWORK_TEST_REDIS_URL;

it.skipIf(!redisUrl)('keeps fresh tracker events, Torznab blocks and security alerts during a delayed purge', async () => {
  expect(['localhost', '127.0.0.1']).toContain(new URL(redisUrl!).hostname);
  const suffix = randomUUID().replaceAll('-', '');
  const prefix = 'test:panic:purge:' + suffix + ':';
  const cache = new Redis(redisUrl!, { keyPrefix: prefix, lazyConnect: true, retryStrategy: () => null });
  const cutoff = Date.now();
  const oldEvent = JSON.stringify({ kind: 'blocked_client', ip: 'old', failures: 1, at: cutoff - 1 });
  const freshEvent = JSON.stringify({ kind: 'blocked_client', ip: 'fresh', failures: 1, at: cutoff + 1 });
  const oldBlock = JSON.stringify({ reason: 'old', blockedAt: cutoff - 1 });
  const freshBlock = JSON.stringify({ reason: 'fresh', blockedAt: cutoff + 1 });
  const oldAlert = JSON.stringify({ type: 'panic_mode', severity: 'critical', title: 'old', description: 'old', timestamp: new Date(cutoff - 1).toISOString() });
  const freshAlert = JSON.stringify({ type: 'panic_mode', severity: 'critical', title: 'fresh', description: 'fresh', timestamp: new Date(cutoff + 1).toISOString() });

  vi.stubEnv('REDIS_KEY_PREFIX', prefix);
  vi.doMock('../server/redis/client', () => ({ redis: cache }));
  try {
    await cache.connect();
    await cache.rpush('tracker:abuse_events', oldEvent, freshEvent);
    await cache.hset('torznab:blocked', 'old', oldBlock, 'fresh', freshBlock);
    await cache.rpush('security:alerts', oldAlert, freshAlert);
    const info = await cache.info('server');
    const runId = /^run_id:([a-f0-9]{40})\r?$/m.exec(info)?.[1];
    expect(runId).toBeTruthy();

    const { purgePanicRedisData } = await import('../server/utils/panicPurge');
    const result = await purgePanicRedisData({
      cursor: '0',
      fixedKeysPurged: true,
      runId,
      trackerAbuseBefore: cutoff,
      torznabBlocksBefore: cutoff,
      securityAlertsBefore: cutoff,
    });

    expect(result.complete).toBe(true);
    expect(await cache.lrange('tracker:abuse_events', 0, -1)).toEqual([freshEvent]);
    expect(await cache.hgetall('torznab:blocked')).toEqual({ fresh: freshBlock });
    expect(await cache.lrange('security:alerts', 0, -1)).toEqual([freshAlert]);
  } finally {
    if (cache.status === 'ready') {
      await cache.del('tracker:abuse_events', 'torznab:blocked', 'security:alerts', 'mcp:activity:generation').catch(() => {});
    }
    cache.disconnect();
    vi.doUnmock('../server/redis/client');
    vi.unstubAllEnvs();
    vi.resetModules();
  }
});
