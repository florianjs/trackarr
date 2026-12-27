import { and, count, desc, eq, gt, ilike, isNotNull, max, or, sql } from 'drizzle-orm';
import { randomUUID } from 'node:crypto';
import { db, schema } from '../db';
import { redis } from '../redis/client';
import { escapeLike } from './validation';
import type { SettingsExecutor } from './settings';
import { PANIC_LOCK_ID } from './panic';

const KEYS = {
  stats: 'mcp:activity:stats',
  journalIndex: 'mcp:activity:journal-index',
  accounts: 'mcp:activity:accounts',
};
const STATS_TTL = 30 * 24 * 60 * 60;
const LOGS_TTL = 7 * 24 * 60 * 60;
const MAX_LOGS = 1000;
const userStatsKey = (userId: string) => `mcp:activity:user:${userId}`;
const journalEntryKey = (id: string) => `mcp:activity:journal-entry:${id}`;

// The index keeps opaque entry IDs. Each record expires independently, even
// if the journal is idle or a newer entry extends the lifetime of the index.
// Redis supplies the configured instance prefix in KEYS; retain it when
// deleting records evicted by the global journal cap.
const appendJournal = `
local now = tonumber(ARGV[1])
local ttl = tonumber(ARGV[2])
local id = ARGV[3]
local cap = tonumber(ARGV[4])
redis.call('zremrangebyscore', KEYS[1], '-inf', now - ttl * 1000)
redis.call('set', KEYS[2], ARGV[5], 'EX', ttl)
redis.call('zadd', KEYS[1], now, id)
local excess = redis.call('zcard', KEYS[1]) - cap
if excess > 0 then
  local prefix = string.sub(KEYS[2], 1, #KEYS[2] - #id)
  for _, evicted in ipairs(redis.call('zrange', KEYS[1], 0, excess - 1)) do
    redis.call('del', prefix .. evicted)
  end
  redis.call('zremrangebyrank', KEYS[1], 0, excess - 1)
end
redis.call('expire', KEYS[1], ttl)
`;

export type McpActivityKind = 'read' | 'write' | 'other';
export type McpActivityOutcome = 'ok' | 'error' | 'limited';

export interface McpActivityEntry {
  connectionId: string;
  userId: string;
  clientId: string;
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
  const durationMs = safeDuration(entry.durationMs);
  const stored: StoredMcpLog = {
    at: Date.now(), userId: entry.userId, clientId: entry.clientId,
    kind: entry.kind, outcome: entry.outcome, ...(entry.tool ? { tool: entry.tool.slice(0, 100) } : {}), durationMs,
  };
  try {
    await db.transaction(async tx => {
      await tx.execute(sql`select pg_advisory_xact_lock_shared(${PANIC_LOCK_ID})`);
      const { panicState, mcpConnections } = schema;
      const [state] = await tx.select({ locked: panicState.isEncrypted }).from(panicState).limit(1);
      if (state?.locked) return;
      // Panic deletes all connections. Even after restore, a response from
      // before the lock must not recreate its account's telemetry.
      const [connection] = await tx.select({ id: mcpConnections.id }).from(mcpConnections).where(and(
        eq(mcpConnections.id, entry.connectionId), eq(mcpConnections.userId, entry.userId),
      )).limit(1);
      if (!connection) return;

      const userStats = userStatsKey(entry.userId);
      const writes = redis.multi()
        .hincrby(KEYS.stats, 'total', 1)
        .hincrby(KEYS.stats, entry.kind === 'read' ? 'reads' : entry.kind === 'write' ? 'writes' : 'other', 1)
        .hincrbyfloat(KEYS.stats, 'durationTotal', durationMs)
        .zadd(KEYS.accounts, stored.at, entry.userId)
        .zremrangebyscore(KEYS.accounts, '-inf', stored.at - STATS_TTL * 1000)
        .expire(KEYS.accounts, STATS_TTL)
        .expire(KEYS.stats, STATS_TTL)
        .hincrby(userStats, 'requests', 1)
        .expire(userStats, STATS_TTL);
      if (entry.outcome === 'error') writes.hincrby(KEYS.stats, 'errors', 1);
      if (entry.outcome === 'limited') writes.hincrby(KEYS.stats, 'limited', 1).hincrby(userStats, 'limited', 1);
      if (entry.log) {
        const id = randomUUID();
        writes.eval(appendJournal, 2, KEYS.journalIndex, journalEntryKey(id),
          stored.at, LOGS_TTL, id, MAX_LOGS, JSON.stringify(stored));
      }
      const result = await writes.exec();
      if (!result || result.some(([error]) => error)) throw new Error('MCP activity write failed');
    });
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
