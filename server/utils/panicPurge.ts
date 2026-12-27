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
];
export const TRACKER_ABUSE_EVENTS_KEY = 'tracker:abuse_events';
export const TORZNAB_BLOCKS_KEY = 'torznab:blocked';
export const SECURITY_ALERTS_KEY = 'security:alerts';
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
  securityAlertsBefore?: number;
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
        ...(typeof saved.securityAlertsBefore === 'number' && Number.isSafeInteger(saved.securityAlertsBefore) && saved.securityAlertsBefore >= 0 && { securityAlertsBefore: saved.securityAlertsBefore }),
      };
    }
  } catch { /* Start again if there is no usable cursor. */ }
  return { cursor: '0', fixedKeysPurged: false };
}

// Redis may execute a request after the caller's timeout. Each script checks
// generation, deadline and expected primary identity on Redis itself. ARGV is
// always generation, deadline, run_id, then the operation-specific values.
const redisGuard = `
  if redis.call('GET', KEYS[1]) ~= ARGV[1] then return -1 end
  local info = redis.call('INFO', 'server')
  local run = string.match(info, 'run_id:([a-f0-9]+)')
  if run ~= ARGV[3] then return -2 end
  local now = redis.call('TIME')
  if tonumber(now[1]) * 1000 + math.floor(tonumber(now[2]) / 1000) >= tonumber(ARGV[2]) then
    return -1
  end
`;

const deleteBeforeDeadline = redisGuard + `
  return redis.call('DEL', unpack(KEYS, 2))
`;

const installGenerationForRun = `
  local now = redis.call('TIME')
  if tonumber(now[1]) * 1000 + math.floor(tonumber(now[2]) / 1000) >= tonumber(ARGV[1]) then return 0 end
  local info = redis.call('INFO', 'server')
  local run = string.match(info, 'run_id:([a-f0-9]+)')
  if run ~= ARGV[2] then return 0 end
  redis.call('SET', KEYS[1], ARGV[3])
  return 1
`;

// Tracker events use tracker::now_ms(), so their at value and the cutoffs
// persisted by the Node app are both Unix milliseconds. Entries with an
// invalid or absent timestamp stay in place to avoid deleting unknown data.
const trimTrackerEventsBeforeDeadline = redisGuard + `
  local entries = redis.call('LRANGE', KEYS[2], 0, -1)
  local kept = {}
  for _, raw in ipairs(entries) do
    local ok, event = pcall(cjson.decode, raw)
    if not ok or type(event) ~= 'table' or type(event.at) ~= 'number' or event.at > tonumber(ARGV[4]) then table.insert(kept, raw) end
  end
  redis.call('DEL', KEYS[2])
  if #kept > 0 then redis.call('RPUSH', KEYS[2], unpack(kept)) end
  return #entries - #kept
`;

const trimTorznabBlocksBeforeDeadline = redisGuard + `
  local entries = redis.call('HGETALL', KEYS[2])
  local removed = 0
  for index = 1, #entries, 2 do
    local ok, block = pcall(cjson.decode, entries[index + 1])
    if ok and type(block) == 'table' and type(block.blockedAt) == 'number' and block.blockedAt <= tonumber(ARGV[4]) then
      redis.call('HDEL', KEYS[2], entries[index])
      removed = removed + 1
    end
  end
  return removed
`;

const trimSecurityAlertsBeforeDeadline = redisGuard + `
  local entries = redis.call('LRANGE', KEYS[2], 0, -1)
  local kept = {}
  for _, raw in ipairs(entries) do
    local ok, alert = pcall(cjson.decode, raw)
    if not ok or type(alert) ~= 'table' or type(alert.timestamp) ~= 'string' or not string.match(alert.timestamp, '^%d%d%d%d%-%d%d%-%d%dT%d%d:%d%d:%d%d%.%d%d%dZ$') or alert.timestamp > ARGV[4] then table.insert(kept, raw) end
  end
  redis.call('DEL', KEYS[2])
  if #kept > 0 then redis.call('RPUSH', KEYS[2], unpack(kept)) end
  return #entries - #kept
`;

const scanBeforeDeadline = redisGuard + `
  local result = redis.call('SCAN', ARGV[4], 'MATCH', ARGV[5], 'COUNT', ARGV[6])
  return { 0, result[1], result[2] }
`;

const verifyBeforeDeadline = redisGuard + `
  return 1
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
    const readRunId = (value: string) => /^run_id:([a-f0-9]{40})\r?$/m.exec(value)?.[1];
    const runId = readRunId(info ?? '');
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
        ...(progress.securityAlertsBefore !== undefined && { securityAlertsBefore: progress.securityAlertsBefore }),
      };
    }
    const cursorContext = {
      runId,
      ...(progress.trackerAbuseBefore !== undefined && { trackerAbuseBefore: progress.trackerAbuseBefore }),
      ...(progress.torznabBlocksBefore !== undefined && { torznabBlocksBefore: progress.torznabBlocksBefore }),
      ...(progress.securityAlertsBefore !== undefined && { securityAlertsBefore: progress.securityAlertsBefore }),
    };
    const installed = await boundedPurge(() =>
      redis.eval(installGenerationForRun, 1, MCP_ACTIVITY_GENERATION, redisDeadline, runId, generation),
    deadline);
    if (installed !== 1) return { complete: false, progress };
    const erase = async (keys: string[]) => {
      const deleted = await boundedPurge(() =>
        redis.eval(deleteBeforeDeadline, keys.length + 1, MCP_ACTIVITY_GENERATION, ...keys, generation, redisDeadline, runId),
      deadline);
      if (typeof deleted !== 'number' || deleted < 0) throw new Error('Panic Redis purge expired');
    };
    const trim = async (script: string, key: string, cutoff: number | string) => {
      const deleted = await boundedPurge(() =>
        redis.eval(script, 2, MCP_ACTIVITY_GENERATION, key, generation, redisDeadline, runId, cutoff),
      deadline);
      if (deleted === -1 || deleted === -2) throw new Error('Panic Redis purge expired');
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
    if (progress.securityAlertsBefore !== undefined) {
      await trim(trimSecurityAlertsBeforeDeadline, SECURITY_ALERTS_KEY, new Date(progress.securityAlertsBefore).toISOString());
    }

    // Visit the instance's namespace once. Advance only after every deletion
    // for the current page is acknowledged, so retries cannot skip that page.
    const keyPrefix = process.env.REDIS_KEY_PREFIX || 'ot:';
    const match = keyPrefix.replace(/[\\*?\[\]]/g, '\\$&') + '*';
    do {
      const scanned = await boundedPurge(() =>
        redis.eval(scanBeforeDeadline, 1, MCP_ACTIVITY_GENERATION, generation, redisDeadline, runId, progress.cursor, match, 500),
      deadline);
      if (!Array.isArray(scanned) || scanned[0] !== 0 || typeof scanned[1] !== 'string' || !Array.isArray(scanned[2])) {
        return { complete: false, progress };
      }
      const [, cursor, keys] = scanned as [number, string, string[]];
      const expired = keys.filter(key => key.startsWith(keyPrefix)).map(key => key.slice(keyPrefix.length))
        .filter(key => panicPurgedPrefixes.some(prefix => key.startsWith(prefix)));
      for (let i = 0; i < expired.length; i += 500) await erase(expired.slice(i, i + 500));
      progress = { cursor, fixedKeysPurged: true, ...cursorContext };
    } while (progress.cursor !== '0');
    const verified = await boundedPurge(() =>
      redis.eval(verifyBeforeDeadline, 1, MCP_ACTIVITY_GENERATION, generation, redisDeadline, runId),
    deadline);
    if (verified !== 1) return { complete: false, progress };
    return { complete: true, progress };
  } catch {
    return { complete: false, progress };
  }
}
