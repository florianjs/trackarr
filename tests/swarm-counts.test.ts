import { describe, it, expect, vi } from 'vitest';

const pipeline = vi.hoisted(() => ({ hmget: vi.fn(), hget: vi.fn(), exec: vi.fn() }));
vi.mock('../server/redis/client', () => ({ redis: { pipeline: () => pipeline } }));

const { getStatsMany, parseSwarmCounts, parseGlobalStats } = await import('../server/redis/cache');

it('reuses hot stats but keeps misses from oversized scans out of the page cache', async () => {
  pipeline.exec
    .mockResolvedValueOnce([[null, ['1:2']], [null, '3']])
    .mockResolvedValueOnce([[null, ['4:5']], [null, '6']])
    .mockResolvedValueOnce([[null, ['7:8']], [null, '9']]);
  await getStatsMany(['popular']);
  const scan = await getStatsMany(['popular', 'rare'], { scanSize: 100_001 });
  expect(scan.get('popular')?.completed).toBe(3);
  expect(scan.get('rare')?.completed).toBe(6);
  const page = await getStatsMany(['popular', 'rare'], { scanSize: 100_000 });
  expect(page.get('rare')?.completed).toBe(9);
  expect(await getStatsMany(['popular', 'rare'])).toEqual(page);
  expect(pipeline.hmget.mock.calls).toEqual([
    ['tracker:swarms', 'popular'], ['tracker:swarms', 'rare'], ['tracker:swarms', 'rare'],
  ]);
});

describe('parseSwarmCounts', () => {
  it('reads "seeders:leechers" published by the tracker', () => {
    expect(parseSwarmCounts('3:7')).toEqual({ seeders: 3, leechers: 7 });
  });

  it('treats a missing or broken value as an empty swarm', () => {
    expect(parseSwarmCounts(null)).toEqual({ seeders: 0, leechers: 0 });
    expect(parseSwarmCounts('')).toEqual({ seeders: 0, leechers: 0 });
    expect(parseSwarmCounts('x:4')).toEqual({ seeders: 0, leechers: 4 });
  });
});

describe('parseGlobalStats', () => {
  it('defaults missing fields to zero', () => {
    expect(parseGlobalStats({ torrents: '2', uniquePeers: '9' })).toMatchObject({
      torrents: 2,
      uniquePeers: 9,
      peers: 0,
      updatedAt: 0,
    });
  });
});
