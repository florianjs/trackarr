import { afterEach, describe, expect, it, vi } from 'vitest';

const redis = vi.hoisted(() => ({
  set: vi.fn(),
  eval: vi.fn(),
  info: vi.fn(),
  scan: vi.fn(),
  time: vi.fn(),
}));

vi.mock('../server/redis/client', () => ({ redis }));

afterEach(() => {
  vi.resetAllMocks();
  vi.useRealTimers();
});

describe('panic Redis purge deadline', () => {
  it('stops before later delete commands when its first Redis command times out', async () => {
    vi.useFakeTimers();
    redis.time.mockImplementation(() => new Promise(() => {}));
    const { purgePanicRedisData } = await import('../server/utils/panicPurge');

    const pending = purgePanicRedisData(undefined, 20);
    await vi.advanceTimersByTimeAsync(20);

    expect(await pending).toEqual({ complete: false, progress: { cursor: '0', fixedKeysPurged: false } });
    expect(redis.set).not.toHaveBeenCalled();
    expect(redis.eval).not.toHaveBeenCalled();
    expect(redis.scan).not.toHaveBeenCalled();
  });

  it('resumes at the last acknowledged scan cursor after the deadline', async () => {
    vi.useFakeTimers();
    redis.time.mockResolvedValue(['1750000000', '0']);
    redis.info.mockResolvedValue('run_id:' + 'a'.repeat(40) + '\r\n');
    redis.set.mockResolvedValue('OK');
    redis.eval.mockResolvedValue(1);
    const prefix = process.env.REDIS_KEY_PREFIX || 'ot:';
    redis.scan.mockResolvedValueOnce(['17', [prefix + 'artwork:poster', prefix + 'keep']])
      .mockImplementationOnce(() => new Promise(() => {}));
    const { purgePanicRedisData, readPanicPurgeProgress } = await import('../server/utils/panicPurge');
    const pending = purgePanicRedisData(readPanicPurgeProgress('true'), 20);
    await vi.advanceTimersByTimeAsync(20);

    const first = await pending;
    expect(first).toEqual({
      complete: false,
      progress: { cursor: '17', fixedKeysPurged: true, runId: 'a'.repeat(40) },
    });
    expect(redis.eval.mock.calls[1]).toContain('artwork:poster');
    expect(redis.eval.mock.calls[1]).not.toContain('keep');

    redis.scan.mockResolvedValueOnce(['0', [prefix + 'mcp:activity:user:fixture']]);
    const second = await purgePanicRedisData(readPanicPurgeProgress(JSON.stringify(first.progress)), 20);
    expect(second.complete).toBe(true);
    expect(redis.scan.mock.calls.map(call => call[0])).toEqual(['0', '17', '17']);
    expect(redis.eval.mock.calls[2]).toContain('mcp:activity:user:fixture');
  });

  it('leaves progress untouched when the Redis run identity cannot be verified', async () => {
    redis.time.mockResolvedValue(['1750000000', '0']);
    redis.info.mockResolvedValue('run_id:not-a-valid-identity\r\n');
    const progress = { cursor: '17', fixedKeysPurged: true, runId: 'a'.repeat(40) };
    const { purgePanicRedisData } = await import('../server/utils/panicPurge');

    await expect(purgePanicRedisData(progress)).resolves.toEqual({ complete: false, progress });
    expect(redis.set).not.toHaveBeenCalled();
    expect(redis.eval).not.toHaveBeenCalled();
    expect(redis.scan).not.toHaveBeenCalled();
  });

  it('keeps durable cutoffs even before fixed-key cleanup has completed', async () => {
    const { readPanicPurgeProgress } = await import('../server/utils/panicPurge');
    expect(readPanicPurgeProgress(JSON.stringify({
      cursor: '0',
      fixedKeysPurged: false,
      trackerAbuseBefore: 1_700_000_000_000,
      torznabBlocksBefore: 1_700_000_000_000,
    }))).toMatchObject({
      cursor: '0',
      fixedKeysPurged: false,
      trackerAbuseBefore: 1_700_000_000_000,
      torznabBlocksBefore: 1_700_000_000_000,
    });
  });

  it('starts again if Redis has restarted or failed over', async () => {
    redis.time.mockResolvedValue(['1750000000', '0']);
    redis.info.mockResolvedValue('run_id:' + 'b'.repeat(40) + '\r\n');
    redis.set.mockResolvedValue('OK');
    redis.eval.mockResolvedValue(1);
    redis.scan.mockResolvedValue(['0', []]);
    const { purgePanicRedisData } = await import('../server/utils/panicPurge');
    const result = await purgePanicRedisData(
      {
        cursor: '17',
        fixedKeysPurged: true,
        runId: 'a'.repeat(40),
        trackerAbuseBefore: 1_700_000_000_000,
        torznabBlocksBefore: 1_700_000_000_000,
      },
    );
    expect(result.complete).toBe(true);
    expect(redis.scan.mock.calls[0]?.[0]).toBe('0');
    expect(redis.eval.mock.calls[0]).toContain('mcp:activity:journal-index');
    expect(result.progress).toMatchObject({
      runId: 'b'.repeat(40),
      trackerAbuseBefore: 1_700_000_000_000,
      torznabBlocksBefore: 1_700_000_000_000,
    });
  });

  it('removes only pre-panic tracker events and Torznab blocks after restoration', async () => {
    redis.time.mockResolvedValue(['1750000000', '0']);
    redis.info.mockResolvedValue('run_id:' + 'a'.repeat(40) + '\r\n');
    redis.set.mockResolvedValue('OK');
    redis.eval.mockResolvedValue(1);
    redis.scan.mockResolvedValue(['0', []]);
    const { purgePanicRedisData, TRACKER_ABUSE_EVENTS_KEY, TORZNAB_BLOCKS_KEY } = await import('../server/utils/panicPurge');

    await expect(purgePanicRedisData({
      cursor: '0',
      fixedKeysPurged: false,
      trackerAbuseBefore: 1_700_000_000_000,
      torznabBlocksBefore: 1_700_000_000_000,
    }))
      .resolves.toMatchObject({ complete: true });
    // The fixed-key deletion leaves fresh decisions alone. The two atomic
    // scripts receive the persistent millisecond cutoffs instead.
    expect(redis.eval.mock.calls[0]).not.toContain(TRACKER_ABUSE_EVENTS_KEY);
    expect(redis.eval.mock.calls[0]).not.toContain(TORZNAB_BLOCKS_KEY);
    const trackerTrim = redis.eval.mock.calls.find(call => call.includes(TRACKER_ABUSE_EVENTS_KEY));
    const blockTrim = redis.eval.mock.calls.find(call => call.includes(TORZNAB_BLOCKS_KEY));
    expect(trackerTrim?.[0]).toContain('LRANGE');
    expect(trackerTrim).toContain(1_700_000_000_000);
    expect(blockTrim?.[0]).toContain('HGETALL');
    expect(blockTrim).toContain(1_700_000_000_000);
  });
});
