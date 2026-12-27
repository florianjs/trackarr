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
];
export const TRACKER_ABUSE_EVENTS_KEY = 'tracker:abuse_events';
const panicPurgedPrefixes = [
  'torznab:user:logs:', // per passkey request logs
  'mcp:activity:user:',
  'mcp:activity:journal-entry:',
  'artwork:', // provider metadata, images, negative matches and previews
];

export interface PanicPurgeProgress {
  cursor: string;
  fixedKeysPurged: boolean;
  runId?: string;
}

export function readPanicPurgeProgress(value: string): PanicPurgeProgress {
  try {
    const saved = JSON.parse(value) as Partial<PanicPurgeProgress> | null;
    if (typeof saved?.cursor === 'string' && /^\d+$/.test(saved.cursor) && saved.fixedKeysPurged === true) {
      return {
        cursor: saved.cursor, fixedKeysPurged: true,
        ...(typeof saved.runId === 'string' && /^[a-f0-9]{40}$/.test(saved.runId) && { runId: saved.runId }),
      };
    }
  } catch { /* Start again if there is no usable cursor. */ }
  return { cursor: '0', fixedKeysPurged: false };
}

// Redis may execute a request after the caller's timeout. Compare the
// generation and deadline on Redis itself before a deletion can take effect.
const deleteBeforeDeadline = `
  if redis.call('GET', KEYS[1]) ~= ARGV[1] then return -1 end
  local now = redis.call('TIME')
  if tonumber(now[1]) * 1000 + math.floor(tonumber(now[2]) / 1000) >= tonumber(ARGV[2]) then
    return -1
  end
  return redis.call('DEL', unpack(KEYS, 2))
`;

/** Run one bounded pass and return the last cursor whose deletions completed. */
export async function purgePanicRedisData(
  progress: PanicPurgeProgress = { cursor: '0', fixedKeysPurged: false },
  deadlineMs = PURGE_DEADLINE_MS,
  options: { includeTrackerAbuseEvents?: boolean } = {},
): Promise<{ complete: boolean; progress: PanicPurgeProgress }> {
  const deadline = Date.now() + deadlineMs;
  const generation = randomUUID();
  try {
    const [seconds, microseconds] = await boundedPurge(() => redis.time(), deadline);
    const redisDeadline = Number(seconds) * 1000 + Math.floor(Number(microseconds) / 1000)
      + Math.max(0, deadline - Date.now());
    const info = await boundedPurge(() => redis.info('server'), deadline);
    const runId = /^run_id:([a-f0-9]{40})\r?$/m.exec(info ?? '')?.[1];
    // A SCAN cursor only belongs to the Redis process that returned it. Do not
    // resume or mark fixed keys as deleted when the current identity is absent
    // or malformed. The persisted marker remains available for a later retry.
    if (!runId) return { complete: false, progress };
    if (progress.runId !== runId) {
      // This also resets legacy progress with no bound identity.
      progress = { cursor: '0', fixedKeysPurged: false, runId };
    }
    const cursorContext = { runId };
    await boundedPurge(() => redis.set(MCP_ACTIVITY_GENERATION, generation), deadline);
    const erase = async (keys: string[]) => {
      const deleted = await boundedPurge(() =>
        redis.eval(deleteBeforeDeadline, keys.length + 1, MCP_ACTIVITY_GENERATION, ...keys, generation, redisDeadline),
      deadline);
      if (deleted === -1) throw new Error('Panic Redis purge expired');
    };

    if (!progress.fixedKeysPurged) {
      const fixedKeys = options.includeTrackerAbuseEvents
        ? [...PANIC_PURGED_KEYS, TRACKER_ABUSE_EVENTS_KEY]
        : PANIC_PURGED_KEYS;
      await erase(fixedKeys);
      progress = { cursor: '0', fixedKeysPurged: true, ...cursorContext };
    }

    // Visit the instance's namespace once. Advance only after every deletion
    // for the current page is acknowledged, so retries cannot skip that page.
    const keyPrefix = process.env.REDIS_KEY_PREFIX || 'ot:';
    const match = keyPrefix.replace(/[\\*?\[\]]/g, '\\$&') + '*';
    do {
      const [cursor, keys] = await boundedPurge(() => redis.scan(progress.cursor, 'MATCH', match, 'COUNT', 500), deadline);
      const expired = keys.filter(key => key.startsWith(keyPrefix)).map(key => key.slice(keyPrefix.length))
        .filter(key => panicPurgedPrefixes.some(prefix => key.startsWith(prefix)));
      for (let i = 0; i < expired.length; i += 500) await erase(expired.slice(i, i + 500));
      progress = { cursor, fixedKeysPurged: true, ...cursorContext };
    } while (progress.cursor !== '0');
    return { complete: true, progress };
  } catch {
    return { complete: false, progress };
  }
}
