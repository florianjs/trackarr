import { and, eq, gt, lte, sql } from 'drizzle-orm';
import { TtlCache } from './ttlCache';
import { db, schema } from '../db';
import { redis } from '../redis/client';
import { getGlobalStats, type GlobalStats } from '../redis/cache';

const CACHE_KEY = 'stats:catalogue:v1';
const CACHE_TTL_SEC = 300;
const HOUR_MS = 3_600_000;
/** Older counters mean the tracker stopped publishing: do not show them */
const MAX_AGE_MS = 30 * 60 * 1000;

interface CatalogueStats {
  members: number;
  torrents: number;
  /** Last 24 one-hour windows, oldest first, ending at updatedAt. */
  hourly: number[];
  /** Total uploaded by all members, in bytes */
  shared: number;
  updatedAt: string;
}

export interface PublicStats extends CatalogueStats {
  /** null when the tracker counters are unavailable */
  activePeers: number | null;
  seededTorrents: number | null;
}

export function swarmNumbers(stats: GlobalStats, now: number) {
  if (stats.updatedAt === 0 || now - stats.updatedAt > MAX_AGE_MS) {
    return { activePeers: null, seededTorrents: null };
  }
  return { activePeers: stats.peers, seededTorrents: stats.seededTorrents };
}

export function hourlySeries(rows: { age: number; count: number }[]) {
  const hours = Array<number>(24).fill(0);
  for (const { age, count } of rows) {
    if (age >= 0 && age < hours.length) hours[23 - age] = count;
  }
  return hours;
}

// Share the refresh when many tabs encounter the same Redis expiry. Also
// bound the frequency of full table aggregates during a Redis outage.
const catalogueCache = new TtlCache<string, CatalogueStats>(5_000, 1);

async function catalogueStats(): Promise<CatalogueStats> {
  const cached = await redis.get(CACHE_KEY).catch(() => null);
  if (cached) {
    try {
      return JSON.parse(cached) as CatalogueStats;
    } catch {
      // Recompute below
    }
  }

  const { users, torrents } = schema;
  const end = new Date();
  const start = new Date(end.getTime() - 24 * HOUR_MS);
  const published = and(eq(torrents.isActive, true), eq(torrents.isApproved, true));
  const [[totals], [catalogue], rows] = await Promise.all([
    db.select({
      members: sql<number>`count(*)::int`,
      shared: sql<string>`coalesce(sum(${users.uploaded}), 0)::text`,
    }).from(users),
    db.select({ count: sql<number>`count(*)::int` }).from(torrents).where(published),
    db.select({
      age: sql<number>`floor(extract(epoch from (${end.toISOString()}::timestamp - ${torrents.createdAt})) / 3600)::int`,
      count: sql<number>`count(*)::int`,
    }).from(torrents)
      .where(and(published, gt(torrents.createdAt, start), lte(torrents.createdAt, end)))
      .groupBy(sql`1`),
  ]);

  // COUNT without GROUP BY always yields a row, even on an empty site.
  if (!totals || !catalogue) throw new Error('Missing catalogue statistics');
  const stats = {
    members: totals.members,
    shared: Number(totals.shared),
    torrents: catalogue.count,
    hourly: hourlySeries(rows),
    updatedAt: end.toISOString(),
  };
  await redis.set(CACHE_KEY, JSON.stringify(stats), 'EX', CACHE_TTL_SEC).catch(() => {});
  return stats;
}

// Cache expensive SQL aggregates independently so missing tracker counters
// neither force a full recount on every request nor delay recovery.
export async function getPublicStats(): Promise<PublicStats> {
  const [catalogue, swarms] = await Promise.all([
    catalogueCache.getOrLoad(CACHE_KEY, catalogueStats),
    getGlobalStats()
      .then(stats => swarmNumbers(stats, Date.now()))
      .catch((err) => {
        console.error('[Stats] Tracker counters unavailable:', err);
        return { activePeers: null, seededTorrents: null };
      }),
  ]);
  return { ...catalogue, ...swarms };
}
