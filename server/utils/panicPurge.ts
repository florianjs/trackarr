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
  'mcp:activity:journal-index',
  'mcp:activity:stats',
  'mcp:activity:accounts',
  'security:alerts', // admin alert inbox: IPs, user agents
];
export const TRACKER_ABUSE_EVENTS_KEY = 'tracker:abuse_events';
export const TORZNAB_BLOCKS_KEY = 'torznab:blocked';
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
  trackerAbuseBefore?: number;
  torznabBlocksBefore?: number;
}

export function readPanicPurgeProgress(value: string): PanicPurgeProgress {
  try {
    const saved = JSON.parse(value) as Partial<PanicPurgeProgress> | null;
    if (typeof saved?.cursor === 'string' && /^\d+$/.test(saved.cursor) && typeof saved.fixedKeysPurged === 'boolean') {
      return {
        cursor: saved.cursor, fixedKeysPurged: saved.fixedKeysPurged,
        ...(typeof saved.runId === 'string' && /^[a-f0-9]{40}$/.test(saved.runId) && { runId: saved.runId }),
        ...(typeof saved.trackerAbuseBefore === 'number' && Number.isSafeInteger(saved.trackerAbuseBefore) && saved.trackerAbuseBefore >= 0 && { trackerAbuseBefore: saved.trackerAbuseBefore }),
        ...(typeof saved.torznabBlocksBefore === 'number' && Number.isSafeInteger(saved.torznabBlocksBefore) && saved.torznabBlocksBefore >= 0 && { torznabBlocksBefore: saved.torznabBlocksBefore }),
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

// Tracker events use tracker::now_ms(), so their at value and the cutoffs
// persisted by the Node app are both Unix milliseconds. Entries with an
// invalid or absent timestamp stay in place to avoid deleting unknown data.
const trimTrackerEventsBeforeDeadline = `
  if redis.call('GET', KEYS[1]) ~= ARGV[1] then return -1 end
  local now = redis.call('TIME')
  if tonumber(now[1]) * 1000 + math.floor(tonumber(now[2]) / 1000) >= tonumber(ARGV[2]) then return -1 end
  local entries = redis.call('LRANGE', KEYS[2], 0, -1)
  local kept = {}
  for _, raw in ipairs(entries) do
    local ok, event = pcall(cjson.decode, raw)
    if not ok or type(event) ~= 'table' or type(event.at) ~= 'number' or event.at > tonumber(ARGV[3]) then table.insert(kept, raw) end
  end
  redis.call('DEL', KEYS[2])
  if #kept > 0 then redis.call('RPUSH', KEYS[2], unpack(kept)) end
  return #entries - #kept
`;

const trimTorznabBlocksBeforeDeadline = `
  if redis.call('GET', KEYS[1]) ~= ARGV[1] then return -1 end
  local now = redis.call('TIME')
  if tonumber(now[1]) * 1000 + math.floor(tonumber(now[2]) / 1000) >= tonumber(ARGV[2]) then return -1 end
  local entries = redis.call('HGETALL', KEYS[2])
  local removed = 0
  for index = 1, #entries, 2 do
    local ok, block = pcall(cjson.decode, entries[index + 1])
    if ok and type(block) == 'table' and type(block.blockedAt) == 'number' and block.blockedAt <= tonumber(ARGV[3]) then
      redis.call('HDEL', KEYS[2], entries[index])
      removed = removed + 1
    end
  end
  return removed
`;

/** Run one bounded pass and return the last cursor whose deletions completed. */
export async function purgePanicRedisData(
  progress: PanicPurgeProgress = { cursor: '0', fixedKeysPurged: false },
  deadlineMs = PURGE_DEADLINE_MS,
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
      // This also resets legacy progress with no bound identity, while keeping
      // durable cutoffs used to protect post-restore tracker decisions.
      progress = {
        cursor: '0',
        fixedKeysPurged: false,
        runId,
        ...(progress.trackerAbuseBefore !== undefined && { trackerAbuseBefore: progress.trackerAbuseBefore }),
        ...(progress.torznabBlocksBefore !== undefined && { torznabBlocksBefore: progress.torznabBlocksBefore }),
      };
    }
    const cursorContext = {
      runId,
      ...(progress.trackerAbuseBefore !== undefined && { trackerAbuseBefore: progress.trackerAbuseBefore }),
      ...(progress.torznabBlocksBefore !== undefined && { torznabBlocksBefore: progress.torznabBlocksBefore }),
    };
    await boundedPurge(() => redis.set(MCP_ACTIVITY_GENERATION, generation), deadline);
    const erase = async (keys: string[]) => {
      const deleted = await boundedPurge(() =>
        redis.eval(deleteBeforeDeadline, keys.length + 1, MCP_ACTIVITY_GENERATION, ...keys, generation, redisDeadline),
      deadline);
      if (deleted === -1) throw new Error('Panic Redis purge expired');
    };
    const trim = async (script: string, key: string, cutoff: number) => {
      const deleted = await boundedPurge(() =>
        redis.eval(script, 2, MCP_ACTIVITY_GENERATION, key, generation, redisDeadline, cutoff),
      deadline);
      if (deleted === -1) throw new Error('Panic Redis purge expired');
    };

    if (!progress.fixedKeysPurged) {
      await erase(PANIC_PURGED_KEYS);
      progress = { cursor: '0', fixedKeysPurged: true, ...cursorContext };
    }

    if (progress.trackerAbuseBefore !== undefined) {
      await trim(trimTrackerEventsBeforeDeadline, TRACKER_ABUSE_EVENTS_KEY, progress.trackerAbuseBefore);
    }
    if (progress.torznabBlocksBefore !== undefined) {
      await trim(trimTorznabBlocksBeforeDeadline, TORZNAB_BLOCKS_KEY, progress.torznabBlocksBefore);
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
