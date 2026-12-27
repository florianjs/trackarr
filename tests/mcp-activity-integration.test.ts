import { randomUUID } from 'node:crypto';
import postgres from 'postgres';
import { expect, it, vi } from 'vitest';

const databaseUrl = process.env.ARTWORK_TEST_DATABASE_URL;

it.skipIf(!databaseUrl)('stores bounded API diagnostics in PostgreSQL and lets panic erase an admitted write', async () => {
  expect(['localhost', '127.0.0.1']).toContain(new URL(databaseUrl!).hostname);
  const suffix = randomUUID().replaceAll('-', '');
  const schemaName = 'mcp_activity_test_' + suffix;
  const scoped = new URL(databaseUrl!);
  scoped.searchParams.set('options', '-c search_path=' + schemaName);
  const control = postgres(databaseUrl!, { max: 1, onnotice: () => {} });
  let closeDatabase: (() => Promise<void>) | undefined;

  vi.stubEnv('DATABASE_URL', scoped.toString());
  try {
    await control.begin(async tx => {
      await tx`create schema ${tx(schemaName)}`;
      await tx`select set_config('search_path', ${schemaName}, true)`;
      await tx`create table users (id text primary key, username text not null, session_version integer not null)`;
      await tx`create table panic_state (id text primary key, is_encrypted boolean not null)`;
      await tx`create table mcp_connections (id text primary key, user_id text not null, client_id text not null, session_version integer not null, expires_at timestamptz not null, last_used_at timestamptz)`;
      await tx`create table mcp_blocked_accounts (user_id text primary key)`;
      await tx`create table mcp_activity_stats (user_id text primary key, requests integer not null default 0, reads integer not null default 0, writes integer not null default 0, errors integer not null default 0, limited integer not null default 0, duration_total_ms bigint not null default 0, last_used_at timestamptz not null default now())`;
      await tx`create table mcp_activity_logs (id uuid primary key default gen_random_uuid(), at timestamptz not null default now(), user_id text not null, client_id text not null, surface text not null, kind text not null, outcome text not null, tool text, duration_ms integer not null)`;
      await tx`insert into users values ('member', 'member', 0)`;
      await tx`insert into mcp_connections values ('connection', 'member', 'client', 0, now() + interval '1 hour', null)`;
    });
    closeDatabase = (await import('../server/db')).closeDatabase;
    const { PANIC_LOCK_ID } = await import('../server/utils/panic');
    const { recordMcpActivity, getMcpActivityLogs, getMcpActivityStats, pruneMcpActivity } = await import('../server/utils/mcpActivity');
    const entry = { connectionId: 'connection', userId: 'member', clientId: 'client', kind: 'read' as const, outcome: 'ok' as const, durationMs: 42, log: true };

    await recordMcpActivity(entry);
    expect(await getMcpActivityStats()).toMatchObject({ total: 1, reads: 1, accounts: 1, avgMs: 42 });
    expect(await getMcpActivityLogs()).toMatchObject([{ userId: 'member', clientId: 'client', kind: 'read', outcome: 'ok', durationMs: 42 }]);

    await control`update ${control(schemaName)}.mcp_activity_stats set last_used_at = now() - interval '31 days'`;
    await recordMcpActivity({ ...entry, log: false });
    expect(await getMcpActivityStats()).toMatchObject({ total: 1, reads: 1, accounts: 1, avgMs: 42 });

    await control.begin(async tx => {
      await tx`select pg_advisory_xact_lock(${PANIC_LOCK_ID})`;
      await tx`delete from ${tx(schemaName)}.mcp_activity_logs`;
      await tx`delete from ${tx(schemaName)}.mcp_activity_stats`;
      await tx`delete from ${tx(schemaName)}.mcp_connections`;
      await tx`insert into ${tx(schemaName)}.panic_state values ('singleton', true)`;
    });
    await recordMcpActivity(entry);
    expect(await getMcpActivityStats()).toMatchObject({ total: 0, accounts: 0 });
    await control`update ${control(schemaName)}.panic_state set is_encrypted = false`;
    await recordMcpActivity(entry);
    expect(await getMcpActivityStats()).toMatchObject({ total: 0, accounts: 0 });
    expect(await getMcpActivityLogs()).toEqual([]);

    await control`insert into ${control(schemaName)}.mcp_activity_logs (at, user_id, client_id, surface, kind, outcome, duration_ms) values (now() - interval '8 days', 'member', 'client', 'rest', 'read', 'ok', 1)`;
    await control`insert into ${control(schemaName)}.mcp_activity_stats (user_id, last_used_at) values ('member', now() - interval '31 days')`;
    await pruneMcpActivity();
    const [logs] = await control`select count(*)::int as count from ${control(schemaName)}.mcp_activity_logs`;
    const [stats] = await control`select count(*)::int as count from ${control(schemaName)}.mcp_activity_stats`;
    expect(logs.count).toBe(0);
    expect(stats.count).toBe(0);
  } finally {
    await closeDatabase?.();
    await control`drop schema if exists ${control(schemaName)} cascade`;
    await control.end();
    vi.unstubAllEnvs();
    vi.resetModules();
  }
});
