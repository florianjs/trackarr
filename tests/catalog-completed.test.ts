import { afterEach, describe, expect, it, vi } from 'vitest';
import { rankCatalog } from '../server/utils/catalogRanking';
import { torrentQuerySchema } from '../server/utils/schemas';
import { getCompletedMany } from '../server/redis/cache';

const client = vi.hoisted(() => ({
  eval_ro: vi.fn(), hget: vi.fn(), exec: vi.fn(),
}));
vi.mock('../server/redis/client', () => ({ redis: { ...client, pipeline: () => client } }));

describe('large catalogue completion counts', () => {
  afterEach(() => {
    vi.clearAllMocks();
    vi.useRealTimers();
  });

  it('only reads swarms for the page and keeps SQL order for ties across batches', async () => {
    const rows = Array.from({ length: 100_001 }, (_, i) => ({ infoHash: String(i) }));
    const full = vi.fn(async () => { throw new Error('unexpected full read'); });
    const completed = vi.fn(async (keys: string[]) => keys.map(k => Number(k) % 512));
    const swarms = vi.fn(async (keys: string[]) => new Map(keys.map(k => [k, {
      seeders: 2, leechers: 1, completed: 0,
    }])));
    const q = torrentQuerySchema.parse({ sortBy: 'completed', minCompleted: 511, page: 2, limit: 2 });
    const result = await rankCatalog(rows, q, full, swarms, completed);
    expect(result.total).toBe(195);
    expect(swarms).toHaveBeenCalledExactlyOnceWith(['1535', '2047']);
    expect(result.stats.get('1535')).toEqual({ seeders: 2, leechers: 1, completed: 511 });
    expect(completed.mock.calls.every(([keys]) => keys.length <= 512)).toBe(true);

    for (const change of [{ maxLeechers: 0 }, { minSeeders: 1 }, { sortBy: 'seeders' as const }]) {
      await expect(rankCatalog(rows, { ...q, ...change }, full, swarms, completed))
        .rejects.toThrow('unexpected full read');
    }
    await expect(rankCatalog(rows.slice(0, 512), q, full, swarms, completed))
      .rejects.toThrow('unexpected full read');
  });

  it('preserves missing positions and rejects failed or partial reads', async () => {
    expect(await getCompletedMany([])).toEqual([]);
    await expect(getCompletedMany(Array(513).fill('a'))).rejects.toThrow('512');
    client.eval_ro.mockResolvedValueOnce(['8', null, '2']).mockResolvedValueOnce(['1'])
      .mockRejectedValueOnce(new Error('WRONGTYPE'));
    expect(await getCompletedMany(['a', 'b', 'c'])).toEqual([8, 0, 2]);
    expect(client.eval_ro).toHaveBeenCalledWith(expect.any(String), 3, 'stats:a', 'stats:b', 'stats:c');
    await expect(getCompletedMany(['a', 'b'])).rejects.toThrow('Incomplete');
    await expect(getCompletedMany(['a'])).rejects.toThrow('WRONGTYPE');
    expect(client.exec).not.toHaveBeenCalled();
  });

  it('backs off after an ACL denial and propagates pipeline errors', async () => {
    vi.useFakeTimers({ now: 0 });
    client.eval_ro.mockRejectedValueOnce(new Error('NOPERM denied'));
    client.exec.mockResolvedValueOnce([[null, '4'], [null, null]])
      .mockResolvedValueOnce([[new Error('read failed'), null]]);
    expect(await getCompletedMany(['a', 'b'])).toEqual([4, 0]);
    await expect(getCompletedMany(['b'])).rejects.toThrow('read failed');
    expect(client.eval_ro).toHaveBeenCalledOnce();
    expect(client.hget).toHaveBeenCalledWith('stats:b', 'completed');
    vi.advanceTimersByTime(60_000);
    client.eval_ro.mockResolvedValueOnce(['7']);
    expect(await getCompletedMany(['b'])).toEqual([7]);
  });
});
