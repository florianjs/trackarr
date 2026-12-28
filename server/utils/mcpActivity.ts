import { and, count, desc, eq, gt, ilike, isNotNull, lt, max, or, sql, sum } from 'drizzle-orm';
import { db, schema } from '../db';
import { PANIC_LOCK_ID } from './panic';
import { escapeLike } from './validation';
import type { SettingsExecutor } from './settings';

const STATS_RETENTION_MS = 30 * 24 * 60 * 60 * 1000;
const LOGS_RETENTION_MS = 7 * 24 * 60 * 60 * 1000;
const MAX_LOGS = 1000;
const ACTIVITY_DEADLINE_MS = 1000;
const JOURNAL_LOCK_ID = 82_219;

export type McpActivityKind = 'read' | 'write' | 'other';
export type McpActivityOutcome = 'ok' | 'error' | 'limited';

export interface McpActivityEntry {
  connectionId: string;
  userId: string;
  clientId: string;
  surface?: 'rest' | 'mcp';
  kind: McpActivityKind;
  outcome: McpActivityOutcome;
  tool?: string;
  durationMs: number;
  log: boolean;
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

function dateBefore(milliseconds: number) {
  return new Date(Date.now() - milliseconds);
}

function bounded<T>(work: Promise<T>): Promise<T> {
  const { promise, reject } = Promise.withResolvers<T>();
  const timer = setTimeout(() => reject(new Error('MCP activity deadline exceeded')), ACTIVITY_DEADLINE_MS);
  timer.unref();
  return Promise.race([work, promise]).finally(() => clearTimeout(timer));
}

/** Diagnostics are deliberately low-priority. The exclusive panic lock waits
 * for an admitted activity transaction, then erases these database rows in
 * the same durable transaction as OAuth grants. */
export async function recordMcpActivity(entry: McpActivityEntry): Promise<void> {
  const deadline = Date.now() + ACTIVITY_DEADLINE_MS;
  const durationMs = safeDuration(entry.durationMs);
  try {
    await bounded(db.transaction(async tx => {
      if (Date.now() >= deadline) return;
      await tx.execute(sql`set local lock_timeout = '250ms'`);
      await tx.execute(sql`set local statement_timeout = '750ms'`);
      await tx.execute(sql`select pg_advisory_xact_lock_shared(${PANIC_LOCK_ID})`);
      const now = new Date();
      const { mcpConnections: connections, panicState, mcpActivityStats: stats, mcpActivityLogs: logs } = schema;
      const [connection] = await tx.select({ id: connections.id }).from(connections).where(and(
        eq(connections.id, entry.connectionId),
        eq(connections.userId, entry.userId),
        gt(connections.expiresAt, now),
      )).limit(1);
      const [panic] = await tx.select({ encrypted: panicState.isEncrypted }).from(panicState).limit(1);
      if (!connection || panic?.encrypted || Date.now() >= deadline) return;
      await tx.delete(stats).where(and(eq(stats.userId, entry.userId), lt(stats.lastUsedAt, dateBefore(STATS_RETENTION_MS))));
      await tx.insert(stats).values({
        userId: entry.userId,
        requests: 1,
        reads: entry.kind === 'read' ? 1 : 0,
        writes: entry.kind === 'write' ? 1 : 0,
        errors: entry.outcome === 'error' ? 1 : 0,
        limited: entry.outcome === 'limited' ? 1 : 0,
        durationTotalMs: durationMs,
        lastUsedAt: now,
      }).onConflictDoUpdate({
        target: stats.userId,
        set: {
          requests: sql`${stats.requests} + 1`,
          reads: sql`${stats.reads} + ${entry.kind === 'read' ? 1 : 0}`,
          writes: sql`${stats.writes} + ${entry.kind === 'write' ? 1 : 0}`,
          errors: sql`${stats.errors} + ${entry.outcome === 'error' ? 1 : 0}`,
          limited: sql`${stats.limited} + ${entry.outcome === 'limited' ? 1 : 0}`,
          durationTotalMs: sql`${stats.durationTotalMs} + ${durationMs}`,
          lastUsedAt: sql`greatest(${stats.lastUsedAt}, ${now.toISOString()}::timestamptz)`,
        },
      });
      if (entry.log) {
        const [journal] = await tx.execute<{ acquired: boolean }>(
          sql`select pg_try_advisory_xact_lock(${JOURNAL_LOCK_ID}) as acquired`,
        );
        if (journal?.acquired) {
          await tx.insert(logs).values({
            at: now,
            userId: entry.userId,
            clientId: entry.clientId,
            surface: entry.surface ?? 'rest',
            kind: entry.kind,
            outcome: entry.outcome,
            ...(entry.tool ? { tool: entry.tool.slice(0, 100) } : {}),
            durationMs,
          });
          await tx.execute(sql`
            delete from ${logs}
            where ${logs.id} in (
              select ${logs.id} from ${logs}
              order by ${logs.at} desc, ${logs.id} desc
              offset ${MAX_LOGS}
            )
          `);
        }
      }
    }));
  } catch {
    console.warn('[MCP] Activity record deferred');
  }
}
export async function getMcpActivityStats(): Promise<McpActivityStats> {
  const { mcpActivityStats: stats } = schema;
  const [row] = await db.select({
    total: sum(stats.requests), reads: sum(stats.reads), writes: sum(stats.writes),
    errors: sum(stats.errors), limited: sum(stats.limited), durationTotalMs: sum(stats.durationTotalMs),
    accounts: count(stats.userId),
  }).from(stats).where(gt(stats.lastUsedAt, dateBefore(STATS_RETENTION_MS)));
  const total = Number(row?.total ?? 0);
  return {
    total, reads: Number(row?.reads ?? 0), writes: Number(row?.writes ?? 0),
    errors: Number(row?.errors ?? 0), limited: Number(row?.limited ?? 0),
    avgMs: total ? Math.round(Number(row?.durationTotalMs ?? 0) / total) : 0,
    accounts: Number(row?.accounts ?? 0),
  };
}

export async function getMcpActivityLogs(limit = 50, offset = 0) {
  const { mcpActivityLogs: logs } = schema;
  const rows = await db.select({
    at: logs.at, userId: logs.userId, clientId: logs.clientId, surface: logs.surface,
    kind: logs.kind, outcome: logs.outcome, tool: logs.tool, durationMs: logs.durationMs,
  }).from(logs).where(gt(logs.at, dateBefore(LOGS_RETENTION_MS)))
    .orderBy(desc(logs.at), desc(logs.id)).limit(limit).offset(offset);
  return rows.map(({ at, tool, ...entry }) => ({ ...entry, at: at.toISOString(), ...(tool !== null && { tool }) }));
}

export async function isMcpAccountBlocked(userId: string, executor: SettingsExecutor = db) {
  const [blocked] = await executor.select({ userId: schema.mcpBlockedAccounts.userId })
    .from(schema.mcpBlockedAccounts).where(eq(schema.mcpBlockedAccounts.userId, userId)).limit(1);
  return Boolean(blocked);
}
export async function listMcpAccounts(limit: number, offset: number, search: string) {
  const now = new Date();
  const cutoff = dateBefore(STATS_RETENTION_MS);
  const { users, mcpConnections: connections, mcpBlockedAccounts: blocks, mcpActivityStats: stats } = schema;
  const connectionLastUsedAt = max(connections.lastUsedAt);
  const rows = await db.select({
    id: users.id,
    username: users.username,
    lastUsedAt: connectionLastUsedAt,
    connections: count(connections.id),
    blockedId: blocks.userId,
    requests: stats.requests,
    limited: stats.limited,
  }).from(users)
    .leftJoin(connections, and(eq(connections.userId, users.id), eq(connections.sessionVersion, users.sessionVersion), gt(connections.expiresAt, now)))
    .leftJoin(blocks, eq(blocks.userId, users.id))
    .leftJoin(stats, and(eq(stats.userId, users.id), gt(stats.lastUsedAt, cutoff)))
    .where(search
      ? ilike(users.username, `%${escapeLike(search)}%`)
      : or(isNotNull(connections.id), isNotNull(blocks.userId)))
    .groupBy(users.id, users.username, blocks.userId, stats.requests, stats.limited)
    .orderBy(desc(connectionLastUsedAt), users.username, users.id)
    .limit(limit).offset(offset);
  return rows.map(row => ({ ...row, requests: row.requests ?? null, limited: row.limited ?? null }));
}

export async function pruneMcpActivity() {
  const { mcpActivityLogs: logs, mcpActivityStats: stats } = schema;
  await Promise.all([
    db.delete(logs).where(lt(logs.at, dateBefore(LOGS_RETENTION_MS))),
    db.delete(stats).where(lt(stats.lastUsedAt, dateBefore(STATS_RETENTION_MS))),
  ]);
}
