import { randomUUID } from 'node:crypto';
import { redis } from '../redis/client';
import { MCP_ACTIVITY_GENERATION } from '../redis/mcpActivity';

const PURGE_DEADLINE_MS = 5000;

function boundedPurge<T>(start: () => Promise<T>, deadline: number): Promise<T> {
  const remaining = deadline - Date.now();
  if (remaining <= 0) return Promise.reject(new Error('Panic Redis purge deadline exceeded'));
  const work = start();
  const { promise, reject } = Promise.withResolvers<T>();
  const timer = setTimeout(() => reject(new Error('Panic Redis purge deadline exceeded')), remaining);
  timer.unref();
  return Promise.race([work, promise]).finally(() => clearTimeout(timer));
}

/**
 * Redis data panic mode deletes instead of encrypting: logs and inboxes
 * holding passkeys, IPs or search queries. Nothing in them is needed to run
 * the site, so they are not restored.
 * Rate-limit and DDoS keys (ratelimit:*, ddos:*) are kept: they expire within
 * 24h and guard the public restore endpoint against brute force.
 */
export const PANIC_PURGED_KEYS = [
  'torznab:logs', // passkey, IP, query, user agent per request
  'torznab:user:stats', // keyed by passkey
  'torznab:blocked', // keyed by passkey
  'mcp:activity:journal-index',
  'mcp:activity:stats',
  'mcp:activity:accounts',
  'security:alerts', // admin alert inbox: IPs, user agents
  'tracker:abuse_events', // raw IPs, user ids, info hashes (tracker service)
];
export const PANIC_PURGED_PATTERNS = [
  'torznab:user:logs:*', // per passkey request logs
  'mcp:activity:user:*',
  'mcp:activity:journal-entry:*',
  'artwork:*', // provider metadata, images, negative matches and previews
];

/** Returns the number of keys deleted */
export async function purgePanicRedisData(deadlineMs = PURGE_DEADLINE_MS): Promise<number> {
  const deadline = Date.now() + deadlineMs;
  // Fence writes admitted before panic before removing any activity keys.
  // MCP telemetry does not hold a PostgreSQL lock while waiting for Redis.
  await boundedPurge(() => redis.set(MCP_ACTIVITY_GENERATION, randomUUID()), deadline);
  let deleted = await boundedPurge(() => redis.del(...PANIC_PURGED_KEYS), deadline);

  // SCAN patterns are not prefixed by ioredis, the keys it returns are
  // prefixed while DEL prefixes again: add and strip the prefix ourselves
  const keyPrefix = process.env.REDIS_KEY_PREFIX || 'ot:';
  for (const pattern of PANIC_PURGED_PATTERNS) {
    let cursor = '0';
    do {
      const [next, keys] = await boundedPurge(() => redis.scan(cursor, 'MATCH', `${keyPrefix}${pattern}`, 'COUNT', 500), deadline);
      cursor = next;
      const unprefixed = keys.map((k) => (k.startsWith(keyPrefix) ? k.slice(keyPrefix.length) : k));
      if (unprefixed.length > 0) deleted += await boundedPurge(() => redis.del(...unprefixed), deadline);
    } while (cursor !== '0');
  }
  return deleted;
}
