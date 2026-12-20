import { afterEach, describe, expect, it, vi } from 'vitest';

const redis = vi.hoisted(() => ({
  multi: vi.fn().mockReturnThis(),
  lpush: vi.fn().mockReturnThis(),
  ltrim: vi.fn().mockReturnThis(),
  incr: vi.fn().mockReturnThis(),
  hincrby: vi.fn().mockReturnThis(),
  expire: vi.fn().mockReturnThis(),
  exec: vi.fn().mockResolvedValue([[null, 1]]),
  hget: vi.fn(), hset: vi.fn(), hdel: vi.fn(), hmget: vi.fn().mockResolvedValue([null, null]),
  lrange: vi.fn().mockResolvedValue([]), llen: vi.fn(), mget: vi.fn(), hlen: vi.fn(), hgetall: vi.fn(),
}));
vi.mock('../../server/redis/client', () => ({ redis }));
import {
  getTorznabLogsByUser, getTorznabRecentLogs, getTorznabStats, getTorznabUserStats,
  isTorznabUserBlocked, logTorznabRequest,
} from '../../server/utils/torznabStats';

const passkey = 'a'.repeat(40);
const request = {
  timestamp: 123, passkey, function: 'download', responseTime: 50, resultCount: 1,
  ip: '2001:db8::17', userAgent: 'test browser', error: 'internal details',
};
const masked = {
  timestamp: 123, passkey: 'aaaaaaaa...', function: 'download', responseTime: 50,
  resultCount: 1, error: 'Request failed',
};

describe('Torznab telemetry', () => {
  afterEach(() => {
    vi.clearAllMocks();
    vi.unstubAllGlobals();
  });

  it('only writes a safe projection and migrates legacy counters', async () => {
    redis.hmget.mockResolvedValueOnce([null, JSON.stringify({ totalRequests: 2, downloadRequests: 1 })]);
    await logTorznabRequest(request);
    expect(redis.lpush).toHaveBeenCalledTimes(2);
    for (const [key, value] of redis.lpush.mock.calls) {
      expect(key).not.toContain(passkey);
      expect(JSON.parse(value)).toEqual(masked);
    }
    const [key, field, value] = redis.hset.mock.calls[0]!;
    expect(field).not.toContain(passkey);
    expect(JSON.parse(value)).toMatchObject({ totalRequests: 3, downloadRequests: 2 });
    expect(redis.hdel).toHaveBeenCalledWith(key, passkey);
    expect(redis.hincrby).toHaveBeenCalledWith('torznab:stats', 'downloadRequests', 1);
    expect(redis.exec).toHaveBeenCalledOnce();
    await getTorznabLogsByUser(passkey);
    expect(redis.llen).toHaveBeenCalledWith(redis.lpush.mock.calls[1]![0]);
  });

  it('filters legacy global entries including IPv6 and invalid rows', async () => {
    redis.llen.mockResolvedValue(2);
    redis.lrange.mockResolvedValue(['{', JSON.stringify(request)]);
    expect(await getTorznabRecentLogs()).toEqual({ logs: [masked], total: 2 });
  });

  it('keeps new and legacy counters aligned in a single batch', async () => {
    redis.hmget.mockResolvedValueOnce(['{"totalRequests":2}', null, null, '{"totalRequests":4}', null, null]);
    expect(await getTorznabUserStats([passkey, 'b'.repeat(40), 'c'.repeat(40)]))
      .toEqual([{ totalRequests: 2 }, { totalRequests: 4 }, null]);
    expect(redis.hmget).toHaveBeenCalledOnce();
  });

  it('batches hourly counters, including missing hours', async () => {
    redis.hlen.mockResolvedValue(2);
    redis.hgetall.mockResolvedValue({});
    redis.mget.mockResolvedValue(['3', null, '5']);
    expect(await getTorznabStats()).toMatchObject({ last24hRequests: 8, uniqueUsers: 2 });
    expect(redis.mget).toHaveBeenCalledOnce();
    expect(redis.mget.mock.calls[0]).toHaveLength(24);
  });

  it('distinguishes no block from a failed lookup', async () => {
    vi.stubGlobal('createError', fields => Object.assign(new Error(), fields));
    redis.hget.mockResolvedValueOnce(null).mockResolvedValueOnce('{"reason":"review"}')
      .mockRejectedValueOnce(new Error('offline'));
    expect(await isTorznabUserBlocked(passkey)).toEqual({ blocked: false });
    expect(await isTorznabUserBlocked(passkey)).toEqual({ blocked: true, reason: 'review' });
    await expect(isTorznabUserBlocked(passkey)).rejects.toMatchObject({ statusCode: 503 });
  });
});
