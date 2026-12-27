import { afterEach, describe, expect, it, vi } from 'vitest';

const redis = vi.hoisted(() => ({
  set: vi.fn(),
  del: vi.fn(),
  scan: vi.fn(),
}));

vi.mock('../server/redis/client', () => ({ redis }));

afterEach(() => {
  vi.clearAllMocks();
  vi.useRealTimers();
});

describe('panic Redis purge deadline', () => {
  it('stops before later delete commands when its first Redis command times out', async () => {
    vi.useFakeTimers();
    redis.set.mockImplementation(() => new Promise(() => {}));
    const { purgePanicRedisData } = await import('../server/utils/panicPurge');

    const pending = purgePanicRedisData(20);
    const rejected = expect(pending).rejects.toThrow('Panic Redis purge deadline exceeded');
    await vi.advanceTimersByTimeAsync(20);

    await rejected;
    expect(redis.del).not.toHaveBeenCalled();
    expect(redis.scan).not.toHaveBeenCalled();
  });
});
