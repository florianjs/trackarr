import { demoSwarm } from '../utils/demo';
import { redis } from './client';
import { TtlCache } from '../utils/ttlCache';
import { trackerInternal } from '../tracker/client';

// Published by the tracker service (tracker/src/publish.rs)
const SWARMS_KEY = 'tracker:swarms'; // info hash → "seeders:leechers"
const STATS_KEY = (infoHash: string) => `stats:${infoHash}`; // completed
const GLOBAL_STATS_KEY = 'tracker:stats';

// ============================================================================
// Peers (live in the tracker's memory)
// ============================================================================
export interface SwarmPeer {
  ipHash: string; // Hashed IP: raw IPs never leave the tracker
  port: number;
  isSeeder: boolean;
  uploaded: number;
  downloaded: number;
  left: number | null;
  updatedAt: number;
}

/**
 * Get all peers for a torrent (empty when the tracker cannot be reached)
 */
export async function getPeers(infoHash: string): Promise<SwarmPeer[]> {
  const swarm = await trackerInternal<{ peers: SwarmPeer[] }>(
    `/internal/swarms/${infoHash}`
  );
  return swarm?.peers ?? [];
}

// ============================================================================
// Stats Operations
// ============================================================================
export interface TorrentStats {
  seeders: number;
  leechers: number;
  completed: number;
}

/** Parse a "seeders:leechers" counter; missing means an empty swarm */
export function parseSwarmCounts(value: string | null | undefined): {
  seeders: number;
  leechers: number;
} {
  const [seeders, leechers] = (value ?? '').split(':').map((n) => parseInt(n, 10));
  return {
    seeders: Number.isFinite(seeders) ? seeders! : 0,
    leechers: Number.isFinite(leechers) ? leechers! : 0,
  };
}

// Keep the existing per-torrent keys. One bounded read-only command avoids
// allocating a client command and promise for every HGET in a catalogue batch.
const READ_COMPLETED = `
  local values = {}
  for i, key in ipairs(KEYS) do
    values[i] = redis.call('HGET', key, 'completed')
  end
  return values
`;
let retryScriptAt = 0;

async function completedBatch(hashes: string[]): Promise<unknown[]> {
  const keys = hashes.map(STATS_KEY);
  if (Date.now() >= retryScriptAt) {
    try {
      const values = await redis.eval_ro(READ_COMPLETED, keys.length, ...keys);
      if (!Array.isArray(values)) throw new Error('Invalid completed reply');
      return values;
    } catch (error) {
      // Older servers and restricted ACLs can still use the original pipeline.
      if (!(error instanceof Error) || !/^(NOPERM|ERR unknown command)/i.test(error.message)) throw error;
      retryScriptAt = Date.now() + 60_000;
    }
  }

  const pipeline = redis.pipeline();
  for (const key of keys) pipeline.hget(key, 'completed');
  const replies = await pipeline.exec();
  return (replies ?? []).map(([error, value]) => {
    if (error) throw error;
    return value;
  });
}

// Preserve input positions, including torrents without a completion counter.
export async function getCompletedMany(hashes: string[]) {
  if (!hashes.length) return [];
  if (hashes.length > 512) throw new RangeError('Completed batch exceeds 512 keys');
  const values = await completedBatch(hashes);
  if (values.length !== hashes.length) throw new Error('Incomplete completed reply');
  return hashes.map((hash, i) => demoSwarm(hash)?.completed ?? parseInt(String(values[i] ?? '0'), 10));
}

// Bulk catalogue scans should neither evict hot pages from statsCache nor
// ask Redis for the completed history of every candidate.
export async function getSwarmCountsMany(hashes: string[]) {
  const counts = await redis.hmget(SWARMS_KEY, ...hashes);
  if (counts.length !== hashes.length) throw new Error('Incomplete swarm reply');
  return new Map(hashes.map((hash, i) => [hash, demoSwarm(hash) ?? parseSwarmCounts(counts[i])]));
}

// Missing fields normally mean empty swarms. A truncated batch or malformed
// counter must never become a catalogue-wide shortage.
export async function sourceReadings(hashes: string[]) {
  const [values, completed] = await Promise.all([
    redis.hmget(SWARMS_KEY, ...hashes), getCompletedMany(hashes),
  ]);
  if (values.length !== hashes.length) throw new Error('Incomplete swarm reply');
  return values.map((value, i) => {
    if (value !== null && !/^\d+:\d+$/.test(value)) throw new Error('Invalid swarm count');
    return {seeders:parseSwarmCounts(value).seeders,completed:completed[i]!};
  });
}

export async function sourcePulse() {
  const [stats, swarms] = await Promise.all([getGlobalStats(), redis.hlen(SWARMS_KEY)]);
  if (stats.peers > 0 && !swarms) return null;
  return stats.updatedAt;
}

// The tracker publishes changed counts every few seconds: Lists, Torznab and
// RSS asking for the same torrents share one read for that long
const STATS_CACHE_MS = 5_000;
const STATS_CACHE_SIZE = 100_000;
const statsCache = new TtlCache<string, TorrentStats>(STATS_CACHE_MS, STATS_CACHE_SIZE);

/**
 * Get stats for several torrents in one Redis round trip (cached per torrent)
 */
export async function getStatsMany(
  infoHashes: string[],
  options?: { scanSize: number }
): Promise<Map<string, TorrentStats>> {
  // A full scan larger than the cache would evict every popular page and
  // then its own first batches. Still use any hits, only bypass admission.
  const cacheMisses = (options?.scanSize ?? infoHashes.length) <= STATS_CACHE_SIZE;
  const result = new Map<string, TorrentStats>();
  const missingSet = new Set<string>();

  for (const hash of infoHashes) {
    const cached = demoSwarm(hash) ?? statsCache.get(hash);
    if (cached) result.set(hash, cached);
    else missingSet.add(hash);
  }
  const missing = [...missingSet];

  if (missing.length > 0) {
    const pipeline = redis.pipeline();
    pipeline.hmget(SWARMS_KEY, ...missing);
    for (const hash of missing) pipeline.hget(STATS_KEY(hash), 'completed');
    const replies = (await pipeline.exec()) ?? [];

    // Each reply is [error, value]: never cache counts built from a failure
    const failure = replies.find(([err]) => err)?.[0];
    if (failure || replies.length !== missing.length + 1) {
      throw failure ?? new Error('Incomplete Redis pipeline reply');
    }

    const counts = (replies[0]![1] as Array<string | null>) ?? [];
    missing.forEach((hash, i) => {
      const completedRaw = replies[i + 1]![1] as string | null;
      const stats = {
        ...parseSwarmCounts(counts[i]),
        completed: parseInt(completedRaw || '0', 10),
      };
      if (cacheMisses) statsCache.set(hash, stats);
      result.set(hash, stats);
    });
  }

  return result;
}

/**
 * Get stats for a torrent (cached for a few seconds)
 */
export async function getStats(infoHash: string): Promise<TorrentStats> {
  const stats = await getStatsMany([infoHash]);
  return stats.get(infoHash)!;
}

// ============================================================================
// Global Stats
// ============================================================================
export interface GlobalStats {
  torrents: number;
  /** Peer entries: a client in 10 swarms counts 10 times */
  peers: number;
  seeders: number;
  leechers: number;
  /** Torrents with at least one seeder */
  seededTorrents: number;
  /** Distinct ip:port */
  uniquePeers: number;
  uniqueSeeders: number;
  /** 0 when the tracker never published */
  updatedAt: number;
}

export function parseGlobalStats(data: Record<string, string>): GlobalStats {
  const n = (key: string) => parseInt(data[key] || '0', 10) || 0;
  return {
    torrents: n('torrents'),
    peers: n('peers'),
    seeders: n('seeders'),
    leechers: n('leechers'),
    seededTorrents: n('seededTorrents'),
    uniquePeers: n('uniquePeers'),
    uniqueSeeders: n('uniqueSeeders'),
    updatedAt: n('updatedAt'),
  };
}

/** Site-wide counters, refreshed by the tracker every minute */
export async function getGlobalStats(): Promise<GlobalStats> {
  return parseGlobalStats(await redis.hgetall(GLOBAL_STATS_KEY));
}
