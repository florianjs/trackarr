import { and, count, desc, eq, gt, ilike, isNotNull, max, notExists, or } from 'drizzle-orm';
import { randomUUID } from 'node:crypto';
import { db, schema } from '../db';
import { redis } from '../redis/client';
import { escapeLike } from './validation';
import { SETTINGS_KEYS, type SettingsExecutor } from './settings';
import { MCP_ACTIVITY_GENERATION } from '../redis/mcpActivity';

const KEYS = {
  stats: 'mcp:activity:stats',
  journalIndex: 'mcp:activity:journal-index',
  accounts: 'mcp:activity:accounts',
};
const STATS_TTL = 30 * 24 * 60 * 60;
const LOGS_TTL = 7 * 24 * 60 * 60;
const MAX_LOGS = 1000;
const ACTIVITY_DEADLINE_MS = 1000;
const userStatsKey = (userId: string) => `mcp:activity:user:${userId}`;
const journalEntryKey = (id: string) => `mcp:activity:journal-entry:${id}`;

// Update the counters and optional journal entry in one fenced Redis command.
// The index contains opaque IDs. Each journal record has its own expiration.
const writeActivity = `
if redis.call('get', KEYS[1]) ~= ARGV[1] then return 0 end
local now = tonumber(ARGV[2])
local statsTtl = tonumber(ARGV[3])
local account = ARGV[4]
local kind = ARGV[5]
local outcome = ARGV[6]
redis.call('hincrby', KEYS[2], 'total', 1)
redis.call('hincrby', KEYS[2], kind, 1)
redis.call('hincrbyfloat', KEYS[2], 'durationTotal', ARGV[7])
redis.call('zadd', KEYS[3], now, account)
redis.call('zremrangebyscore', KEYS[3], '-inf', now - statsTtl * 1000)
redis.call('hincrby', KEYS[4], 'requests', 1)
if outcome == 'error' then redis.call('hincrby', KEYS[2], 'errors', 1) end
if outcome == 'limited' then
  redis.call('hincrby', KEYS[2], 'limited', 1)
  redis.call('hincrby', KEYS[4], 'limited', 1)
end
for key = 2, 4 do redis.call('expire', KEYS[key], statsTtl) end
if ARGV[8] == '' then return 1 end

local id = ARGV[8]
local ttl = tonumber(ARGV[9])
local cap = tonumber(ARGV[10])
redis.call('zremrangebyscore', KEYS[5], '-inf', now - ttl * 1000)
redis.call('set', KEYS[6], ARGV[11], 'EX', ttl)
redis.call('zadd', KEYS[5], now, id)
local excess = redis.call('zcard', KEYS[5]) - cap
if excess > 0 then
  local prefix = string.sub(KEYS[6], 1, #KEYS[6] - #id)
  for _, evicted in ipairs(redis.call('zrange', KEYS[5], 0, excess - 1)) do
    redis.call('del', prefix .. evicted)
  end
  redis.call('zremrangebyrank', KEYS[5], 0, excess - 1)
end
redis.call('expire', KEYS[5], ttl)
return 1
`;

function boundedRedis<T>(start: () => Promise<T>, deadline: number, isActive: () => boolean): Promise<T> {
  const remaining = deadline - Date.now();
  if (!isActive() || remaining <= 0) return Promise.reject(new Error('MCP activity deadline exceeded'));
  const command = start();
  const { promise, reject } = Promise.withResolvers<T>();
  const timer = setTimeout(() => reject(new Error('MCP activity Redis deadline exceeded')), remaining);
  timer.unref();
  return Promise.race([command, promise]).finally(() => clearTimeout(timer));
}

function boundedActivity<T>(work: Promise<T>, deadline: number, deactivate: () => void): Promise<T> {
  const remaining = deadline - Date.now();
  if (remaining <= 0) {
    deactivate();
    return Promise.reject(new Error('MCP activity deadline exceeded'));
  }
  const { promise, reject } = Promise.withResolvers<T>();
  const timer = setTimeout(() => {
    deactivate();
    reject(new Error('MCP activity deadline exceeded'));
  }, remaining);
  timer.unref();
  return Promise.race([work, promise]).finally(() => clearTimeout(timer));
}

async function activityGeneration(deadline: number, isActive: () => boolean) {
  const existing = await boundedRedis(() => redis.get(MCP_ACTIVITY_GENERATION), deadline, isActive);
  if (existing) return existing;
  if (!isActive() || Date.now() >= deadline) return null;
  const initial = randomUUID();
  const created = await boundedRedis(() => redis.set(MCP_ACTIVITY_GENERATION, initial, 'NX'), deadline, isActive);
  if (created || !isActive() || Date.now() >= deadline) return created ? initial : null;
  return boundedRedis(() => redis.get(MCP_ACTIVITY_GENERATION), deadline, isActive);
}

export type McpActivityKind = 'read' | 'write' | 'other';
export type McpActivityOutcome = 'ok' | 'error' | 'limited';

export interface McpActivityEntry {
  connectionId: string;
  userId: string;
  clientId: string;
  surface?: 'mcp' | 'rest';
  kind: McpActivityKind;
  outcome: McpActivityOutcome;
  tool?: string;
  durationMs: number;
  log: boolean;
}

interface StoredMcpLog {
  at: number;
  userId: string;
  clientId: string;
  surface?: 'mcp' | 'rest';
  kind: McpActivityKind;
  outcome: McpActivityOutcome;
  tool?: string;
  durationMs: number;
}

export interface McpActivityStats {
  total: number;
  reads: number;
  writes: number;
  errors: number;
  limited: number;
  avgMs: number;
  accounts: number;
}

function safeDuration(value: number) {
  return Number.isFinite(value) ? Math.max(0, Math.min(Math.round(value), 60_000)) : 0;
}

/** Statistics and diagnostic records contain only a member id, registered
 * client id, tool name, result class and bounded duration. Tokens, request
 * content, addresses and internal errors never reach Redis. */
export async function recordMcpActivity(entry: McpActivityEntry): Promise<void> {
  const deadline = Date.now() + ACTIVITY_DEADLINE_MS;
  let active = true;
  const deactivate = () => { active = false; };
  const isActive = () => active && Date.now() < deadline;
  try {
    await boundedActivity((async () => {
      const durationMs = safeDuration(entry.durationMs);
      const stored: StoredMcpLog = {
        at: Date.now(), userId: entry.userId, clientId: entry.clientId,
        surface: entry.surface ?? 'mcp', kind: entry.kind, outcome: entry.outcome, ...(entry.tool ? { tool: entry.tool.slice(0, 100) } : {}), durationMs,
      };
      // Capture the Redis generation before checking PostgreSQL. If panic has
      // already purged the journal, the old connection is gone. Otherwise the
      // later generation change rejects any delayed Redis write from this call.
      const generation = await activityGeneration(deadline, isActive);
      if (!generation) return;
      const { mcpConnections, panicState, settings } = schema;
      const [connection] = await boundedActivity(db.select({ id: mcpConnections.id }).from(mcpConnections).where(and(
        eq(mcpConnections.id, entry.connectionId), eq(mcpConnections.userId, entry.userId),
        notExists(db.select({ id: panicState.id }).from(panicState).where(eq(panicState.isEncrypted, true))),
        notExists(db.select({ key: settings.key }).from(settings).where(eq(settings.key, SETTINGS_KEYS.PANIC_REDIS_PURGE_PENDING))),
      )).limit(1), deadline, deactivate);
      if (!connection || !isActive()) return;

      const id = entry.log ? randomUUID() : '';
      await boundedRedis(() => redis.eval(writeActivity, 6,
        MCP_ACTIVITY_GENERATION, KEYS.stats, KEYS.accounts, userStatsKey(entry.userId),
        KEYS.journalIndex, journalEntryKey(id),
        generation, stored.at, STATS_TTL, entry.userId,
        entry.kind === 'read' ? 'reads' : entry.kind === 'write' ? 'writes' : 'other',
        entry.outcome, durationMs, id, LOGS_TTL, MAX_LOGS, JSON.stringify(stored),
      ), deadline, isActive);
    })(), deadline, deactivate);
  } catch {
    // Activity telemetry must never change the outcome of a member action.
    console.warn('[MCP] Activity record deferred');
  }
}

export async function getMcpActivityStats(): Promise<McpActivityStats> {
  try {
    const [raw, accounts] = await Promise.all([
      redis.hgetall(KEYS.stats), redis.zcount(KEYS.accounts, Date.now() - STATS_TTL * 1000, '+inf'),
    ]);
    const total = Number(raw.total ?? 0);
    return {
      total,
      reads: Number(raw.reads ?? 0),
      writes: Number(raw.writes ?? 0),
      errors: Number(raw.errors ?? 0),
      limited: Number(raw.limited ?? 0),
      avgMs: total ? Math.round(Number(raw.durationTotal ?? 0) / total) : 0,
      accounts,
    };
  } catch {
    throw createError({ statusCode: 503, message: 'MCP activity is temporarily unavailable' });
  }
}

export async function getMcpActivityLogs(limit = 50, offset = 0) {
  try {
    const ids = await redis.zrevrangebyscore(KEYS.journalIndex, '+inf', Date.now() - LOGS_TTL * 1000, 'LIMIT', offset, limit);
    if (!ids.length) return [];
    const rows = await redis.mget(...ids.map(journalEntryKey));
    return rows.flatMap(row => {
      if (!row) return [];
      try {
        const parsed = JSON.parse(row) as Partial<StoredMcpLog>;
        const at = Number(parsed.at);
        if (!Number.isFinite(at) || at < Date.now() - LOGS_TTL * 1000 || typeof parsed.userId !== 'string' || typeof parsed.clientId !== 'string' ||
            !['read', 'write', 'other'].includes(parsed.kind ?? '') || !['ok', 'error', 'limited'].includes(parsed.outcome ?? '')) return [];
        return [{
          at: new Date(at).toISOString(), userId: parsed.userId, clientId: parsed.clientId,
          surface: parsed.surface === 'rest' ? 'rest' as const : 'mcp' as const,
          kind: parsed.kind as McpActivityKind, outcome: parsed.outcome as McpActivityOutcome,
          ...(typeof parsed.tool === 'string' ? { tool: parsed.tool } : {}), durationMs: safeDuration(Number(parsed.durationMs)),
        }];
      } catch { return []; }
    });
  } catch {
    throw createError({ statusCode: 503, message: 'MCP activity is temporarily unavailable' });
  }
}

export async function isMcpAccountBlocked(userId: string, executor: SettingsExecutor = db) {
  const [blocked] = await executor.select({ userId: schema.mcpBlockedAccounts.userId })
    .from(schema.mcpBlockedAccounts).where(eq(schema.mcpBlockedAccounts.userId, userId)).limit(1);
  return Boolean(blocked);
}

export async function listMcpAccounts(limit: number, offset: number, search: string) {
  const now = new Date();
  const { users, mcpConnections: connections, mcpBlockedAccounts: blocks } = schema;
  const lastUsedAt = max(connections.lastUsedAt);
  const rows = await db.select({
    id: users.id, username: users.username, lastUsedAt,
    connections: count(connections.id), blockedId: blocks.userId,
  }).from(users)
    .leftJoin(connections, and(eq(connections.userId, users.id), eq(connections.sessionVersion, users.sessionVersion), gt(connections.expiresAt, now)))
    .leftJoin(blocks, eq(blocks.userId, users.id))
    .where(search ? ilike(users.username, `%${escapeLike(search)}%`) : or(isNotNull(connections.id), isNotNull(blocks.userId)))
    .groupBy(users.id, users.username, blocks.userId)
    .orderBy(desc(lastUsedAt), users.username, users.id)
    .limit(limit).offset(offset);
  const reads = redis.pipeline();
  for (const row of rows) reads.hmget(userStatsKey(row.id), 'requests', 'limited');
  const results = rows.length ? await reads.exec().catch(() => null) : [];
  return rows.map((row, index) => {
    const bucket = results?.[index];
    const values = bucket && !bucket[0] && Array.isArray(bucket[1]) ? bucket[1] : null;
    return { ...row, requests: values ? Number(values[0] ?? 0) : null, limited: values ? Number(values[1] ?? 0) : null };
  });
}
