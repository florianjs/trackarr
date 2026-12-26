import { beforeEach, describe, expect, it, vi } from 'vitest';

const { redis, chain } = vi.hoisted(() => {
  const chain = { incr: vi.fn(), expire: vi.fn(), exec: vi.fn() };
  return { chain, redis: { hget: vi.fn(), hdel: vi.fn(), multi: vi.fn(() => chain) } };
});
vi.mock('../../server/redis/client', () => ({ redis }));
vi.mock('../../server/utils/alerts', () => ({ SecurityAlertType: {}, sendSecurityAlert: vi.fn(async () => {}) }));

const event = { node: { req: { socket: { remoteAddress: '203.0.113.9' }, headers: {} } } };

describe('detectDDoS and the blacklist', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubGlobal('createError', (error: object) => Object.assign(new Error('refused'), error));
    chain.incr.mockReturnValue(chain);
    chain.expire.mockReturnValue(chain);
    chain.exec.mockResolvedValue([[null, 1], [null, 1]]);
    redis.hget.mockResolvedValue(JSON.stringify({ reason: 'x', violations: 1, expiresAt: Date.now() + 60_000 }));
  });

  it('refuses a blacklisted address when called on its own', async () => {
    const { detectDDoS } = await import('../../server/utils/rateLimit');
    await expect(detectDDoS(event)).rejects.toMatchObject({ statusCode: 403 });
    expect(chain.incr).not.toHaveBeenCalled();
  });

  it('does not read the blacklist twice, and still counts the request', async () => {
    const { detectDDoS } = await import('../../server/utils/rateLimit');
    await detectDDoS(event, true);
    expect(redis.hget).not.toHaveBeenCalled();
    expect(chain.incr).toHaveBeenCalledOnce();
  });
});
