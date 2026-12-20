/**
 * Torznab API Statistics and Logging
 * Tracks API usage, logs requests, and manages user-specific stats
 */

import { createHash } from 'node:crypto';
import { redis } from '../redis/client';

// Redis key prefixes
const KEYS = {
  STATS: 'torznab:stats',
  LOGS: 'torznab:logs',
  USER_STATS: 'torznab:user:stats',
  USER_LOGS: 'torznab:user:logs',
  BLOCKED: 'torznab:blocked',
  HOURLY: 'torznab:hourly',
  RATE_LIMIT_HITS: 'torznab:rate_limit_hits',
};

// Stats TTL (30 days)
const STATS_TTL = 30 * 24 * 60 * 60;
// Logs TTL (7 days)
const LOGS_TTL = 7 * 24 * 60 * 60;

interface TorznabLogEntry {
  timestamp: number;
  passkey: string;
  function: string;
  query?: string;
  responseTime: number;
  resultCount: number;
  error?: string;
}

// The dashboard displays an eight-character prefix. The rest of the
// identifier distinguishes users without putting a credential in Redis logs.
function statsId(passkey: string) {
  return passkey.slice(0, 8) + ':' + createHash('sha256').update(passkey).digest('hex');
}

// Apply on write and on read: older lists can still contain raw credentials,
// addresses, user agents or internal errors until they expire.
function safeLog(entry: TorznabLogEntry): TorznabLogEntry {
  return {
    timestamp: entry.timestamp,
    passkey: entry.passkey.slice(0, 8) + '...',
    function: entry.function,
    query: entry.query,
    responseTime: entry.responseTime,
    resultCount: entry.resultCount,
    error: entry.error ? 'Request failed' : undefined,
  };
}

interface TorznabUserStats {
  totalRequests: number;
  searchRequests: number;
  downloadRequests: number;
  lastRequest: number;
  rateLimitHits: number;
}

interface TorznabStats {
  totalRequests: number;
  searchRequests: number;
  downloadRequests: number;
  capsRequests: number;
  tvSearchRequests: number;
  movieSearchRequests: number;
  errorsCount: number;
  uniqueUsers: number;
  avgResponseTime: number;
  last24hRequests: number;
}

// ============================================================================
// Global Stats
// ============================================================================

/**
 * Get all Torznab stats
 */
export async function getTorznabStats(hourly = getTorznabRequestsByHour()): Promise<TorznabStats> {
  try {
    const [data, uniqueUsers, hours] = await Promise.all([
      redis.hgetall(KEYS.STATS),
      redis.hlen(KEYS.USER_STATS),
      hourly,
    ]);
    const last24hRequests = hours.reduce((sum, row) => sum + row.count, 0);

    return {
      totalRequests: parseInt(data.totalRequests || '0', 10),
      searchRequests: parseInt(data.searchRequests || '0', 10),
      downloadRequests: parseInt(data.downloadRequests || '0', 10),
      capsRequests: parseInt(data.capsRequests || '0', 10),
      tvSearchRequests: parseInt(data.tvSearchRequests || '0', 10),
      movieSearchRequests: parseInt(data.movieSearchRequests || '0', 10),
      errorsCount: parseInt(data.errorsCount || '0', 10),
      uniqueUsers,
      avgResponseTime: parseFloat(data.avgResponseTime || '0'),
      last24hRequests,
    };
  } catch (error) {
    console.error('[Torznab Stats] Failed to get stats:', error);
    return {
      totalRequests: 0,
      searchRequests: 0,
      downloadRequests: 0,
      capsRequests: 0,
      tvSearchRequests: 0,
      movieSearchRequests: 0,
      errorsCount: 0,
      uniqueUsers: 0,
      avgResponseTime: 0,
      last24hRequests: 0,
    };
  }
}

/**
 * Log a Torznab request
 */
export async function logTorznabRequest(entry: TorznabLogEntry): Promise<void> {
  try {
    const logEntry = JSON.stringify(safeLog(entry));

    const userLogKey = `${KEYS.USER_LOGS}:${statsId(entry.passkey)}`;
    const hourKey = `${KEYS.HOURLY}:${Math.floor(Date.now() / 3_600_000)}`;
    // Batch the bounded lists, counters and expiration in one round trip.
    const writes = redis.multi()
      .lpush(KEYS.LOGS, logEntry).ltrim(KEYS.LOGS, 0, 999).expire(KEYS.LOGS, LOGS_TTL)
      .lpush(userLogKey, logEntry).ltrim(userLogKey, 0, 99).expire(userLogKey, LOGS_TTL)
      .incr(hourKey).expire(hourKey, 25 * 60 * 60)
      .hincrby(KEYS.STATS, 'totalRequests', 1).expire(KEYS.STATS, STATS_TTL);
    const counter = entry.function === 'tvsearch' ? 'tvSearch' : entry.function;
    if (['caps', 'search', 'tvSearch', 'movie', 'download'].includes(counter)) {
      writes.hincrby(KEYS.STATS, counter + 'Requests', 1);
    }
    if (entry.error) writes.hincrby(KEYS.STATS, 'errorsCount', 1);
    const results = await writes.exec();
    if (!results || results.some(([error]) => error)) throw new Error('Log transaction failed');

    // Update user stats
    await updateUserStats(entry.passkey, entry.function);

    // Update rolling average response time
    const [avg, requests] = await redis.hmget(KEYS.STATS, 'avgResponseTime', 'totalRequests');
    const currentAvg = Number(avg ?? 0);
    const total = Number(requests ?? 1);
    const newAvg = (currentAvg * (total - 1) + entry.responseTime) / total;
    await redis.hset(KEYS.STATS, 'avgResponseTime', newAvg.toFixed(2));
  } catch {
    console.error('[Torznab Stats] Failed to log request');
  }
}

/**
 * Get recent logs with pagination
 */
export async function getTorznabRecentLogs(
  limit = 50,
  offset = 0
): Promise<{ logs: TorznabLogEntry[]; total: number }> {
  return readLogs(KEYS.LOGS, limit, offset);
}

export async function getTorznabLogsByUser(passkey: string, limit = 50, offset = 0) {
  return readLogs(`${KEYS.USER_LOGS}:${statsId(passkey)}`, limit, offset);
}

async function readLogs(key: string, limit: number, offset: number) {
  try {
    const [total, rows] = await Promise.all([
      redis.llen(key), redis.lrange(key, offset, offset + limit - 1),
    ]);
    const logs = rows.flatMap(row => {
      try {
        return [safeLog(JSON.parse(row))];
      } catch {
        return [];
      }
    });
    return { logs, total };
  } catch {
    console.error('[Torznab Stats] Failed to read logs');
    return { logs: [], total: 0 };
  }
}

// ============================================================================
// User Stats
// ============================================================================

/**
 * Update user-specific stats
 */
async function updateUserStats(passkey: string, func: string): Promise<void> {
  try {
    const key = KEYS.USER_STATS;
    const id = statsId(passkey);
    const [current, legacy] = await redis.hmget(key, id, passkey);
    const existing = current ?? legacy;

    const stats: TorznabUserStats = existing
      ? JSON.parse(existing)
      : {
          totalRequests: 0,
          searchRequests: 0,
          downloadRequests: 0,
          lastRequest: 0,
          rateLimitHits: 0,
        };

    stats.totalRequests++;
    stats.lastRequest = Date.now();

    if (func === 'search' || func === 'tvsearch' || func === 'movie') {
      stats.searchRequests++;
    } else if (func === 'download') {
      stats.downloadRequests++;
    }

    await redis.hset(key, id, JSON.stringify(stats));
    if (legacy) await redis.hdel(key, passkey);
    await redis.expire(key, STATS_TTL);
  } catch {
    console.error('[Torznab Stats] Failed to update user stats');
  }
}

/** One lookup per page. Existing counters move to the new field on write. */
export async function getTorznabUserStats(passkeys: string[]): Promise<(TorznabUserStats | null)[]> {
  if (!passkeys.length) return [];
  try {
    const fields = passkeys.flatMap(key => [statsId(key), key]);
    const values = await redis.hmget(KEYS.USER_STATS, ...fields);
    return passkeys.map((_, i) => {
      const value = values[2 * i] ?? values[2 * i + 1];
      try {
        return value ? JSON.parse(value) : null;
      } catch {
        return null;
      }
    });
  } catch {
    console.error('[Torznab Stats] Failed to get user stats');
    return passkeys.map(() => null);
  }
}

/**
 * Clear stats for a specific user (used when resetting passkey)
 */
export async function clearTorznabUserStats(passkey: string): Promise<void> {
  try {
    await redis.hdel(KEYS.USER_STATS, statsId(passkey), passkey);
    await redis.del(`${KEYS.USER_LOGS}:${statsId(passkey)}`, `${KEYS.USER_LOGS}:${passkey}`);
  } catch {
    console.error('[Torznab Stats] Failed to clear user stats');
  }
}

/**
 * Get top users by request count
 */
export async function getTorznabTopUsers(
  limit = 10
): Promise<Array<{ passkey: string; stats: TorznabUserStats }>> {
  try {
    const allStats = await redis.hgetall(KEYS.USER_STATS);
    const users: Array<{ passkey: string; stats: TorznabUserStats }> = [];

    for (const [passkey, data] of Object.entries(allStats)) {
      try {
        const stats = JSON.parse(data);
        users.push({
          passkey: `${passkey.substring(0, 8)}...`,
          stats,
        });
      } catch {
        // Skip invalid entries
      }
    }

    // Sort by total requests
    return users
      .sort((a, b) => b.stats.totalRequests - a.stats.totalRequests)
      .slice(0, limit);
  } catch (error) {
    console.error('[Torznab Stats] Failed to get top users:', error);
    return [];
  }
}

/**
 * Get requests by hour (last N hours)
 */
export async function getTorznabRequestsByHour(
  hours = 24
): Promise<Array<{ hour: number; count: number }>> {
  try {
    if (!hours) return [];
    const currentHour = Math.floor(Date.now() / 3_600_000);
    const buckets = Array.from({ length: hours }, (_, i) => currentHour - hours + 1 + i);
    const counts = await redis.mget(...buckets.map(hour => `${KEYS.HOURLY}:${hour}`));
    return buckets.map((hour, i) => ({
      hour: hour * 3_600_000,
      count: Number(counts[i] ?? 0),
    }));
  } catch (error) {
    console.error('[Torznab Stats] Failed to get hourly requests:', error);
    return [];
  }
}

/**
 * Track rate limit hit
 */
export async function trackRateLimitHit(passkey: string): Promise<void> {
  try {
    // Update global count
    await redis.hincrby(KEYS.RATE_LIMIT_HITS, 'total', 1);
    await redis.expire(KEYS.RATE_LIMIT_HITS, STATS_TTL);

    // Update user stats
    const id = statsId(passkey);
    const [current, legacy] = await redis.hmget(KEYS.USER_STATS, id, passkey);
    const existing = current ?? legacy;
    if (existing) {
      const stats = JSON.parse(existing);
      stats.rateLimitHits = (stats.rateLimitHits || 0) + 1;
      await redis.hset(KEYS.USER_STATS, id, JSON.stringify(stats));
      if (legacy) await redis.hdel(KEYS.USER_STATS, passkey);
    }
  } catch {
    console.error('[Torznab Stats] Failed to track rate limit hit');
  }
}

/**
 * Get rate limit hit stats
 */
export async function getTorznabRateLimitHits(): Promise<{
  total: number;
  byHour: Array<{ hour: number; count: number }>;
}> {
  try {
    const data = await redis.hgetall(KEYS.RATE_LIMIT_HITS);
    return {
      total: parseInt(data.total || '0', 10),
      byHour: [], // Could implement hourly tracking if needed
    };
  } catch (error) {
    console.error('[Torznab Stats] Failed to get rate limit hits:', error);
    return { total: 0, byHour: [] };
  }
}

// ============================================================================
// User Blocking
// ============================================================================

/**
 * Block a user from Torznab API
 */
export async function blockTorznabUser(
  passkey: string,
  reason: string
): Promise<void> {
  try {
    await redis.hset(
      KEYS.BLOCKED,
      passkey,
      JSON.stringify({
        reason,
        blockedAt: Date.now(),
      })
    );
  } catch (error) {
    console.error('[Torznab Stats] Failed to block user:', error);
  }
}

/**
 * Unblock a user from Torznab API
 */
export async function unblockTorznabUser(passkey: string): Promise<void> {
  try {
    await redis.hdel(KEYS.BLOCKED, passkey);
  } catch (error) {
    console.error('[Torznab Stats] Failed to unblock user:', error);
  }
}

/**
 * Copy an API block to a new passkey before a reset, so the reset does not
 * lift it. Throws on Redis errors: better no reset than a lost block.
 * Returns whether there was a block.
 */
export async function copyTorznabBlock(oldPasskey: string, newPasskey: string): Promise<boolean> {
  const data = await redis.hget(KEYS.BLOCKED, oldPasskey);
  if (!data) return false;
  await redis.hset(KEYS.BLOCKED, newPasskey, data);
  return true;
}

/**
 * Check if a user is blocked
 */
export async function isTorznabUserBlocked(
  passkey: string
): Promise<{ blocked: boolean; reason?: string }> {
  try {
    const data = await redis.hget(KEYS.BLOCKED, passkey);
    if (!data) return { blocked: false };

    const entry = JSON.parse(data);
    return { blocked: true, reason: entry.reason };
  } catch {
    // An unavailable block list is not an authorization decision.
    throw createError({ statusCode: 503, message: 'Torznab access check unavailable' });
  }
}
