import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import postgres from 'postgres';
import { expect, it } from 'vitest';

const databaseUrl = process.env.ARTWORK_TEST_DATABASE_URL;

it.skipIf(!databaseUrl)('clears REST authorization state when any app activates Panic Mode', async () => {
  expect(['localhost', '127.0.0.1']).toContain(new URL(databaseUrl!).hostname);
  const suffix = randomUUID().replaceAll('-', '');
  const schemaName = 'mcp_panic_trigger_' + suffix;
  const scopedDatabase = new URL(databaseUrl!);
  scopedDatabase.searchParams.set('options', '-c search_path=' + schemaName);
  const control = postgres(databaseUrl!, { max: 1, onnotice: () => {} });
  const sql = postgres(scopedDatabase.toString(), { max: 1, onnotice: () => {} });
  const migration = await readFile('server/db/migrations/0066_mcp_panic_cleanup.sql', 'utf8');

  try {
    await control.unsafe(`create schema ${schemaName}`);
    await sql.unsafe(`
      create extension if not exists pgcrypto;
      create table settings (key text primary key, value text not null, updated_at timestamptz not null default now());
      create table panic_state (id text primary key, is_encrypted boolean not null, encrypted_at timestamptz);
      create table mcp_oauth_records (key text primary key);
      create table mcp_connections (id text primary key);
      create table mcp_activity_logs (id text primary key);
      create table mcp_activity_stats (user_id text primary key);
    `);
    await sql.unsafe(migration);

    await sql.unsafe(`
      insert into mcp_oauth_records values ('oauth');
      insert into mcp_connections values ('connection');
      insert into mcp_activity_logs values ('journal');
      insert into mcp_activity_stats values ('member');
      insert into panic_state values ('singleton', true, now());
    `);
    const [counts] = await sql`
      select
        (select count(*)::int from mcp_oauth_records) as oauth,
        (select count(*)::int from mcp_connections) as connections,
        (select count(*)::int from mcp_activity_logs) as logs,
        (select count(*)::int from mcp_activity_stats) as stats
    `;
    expect(counts).toEqual({ oauth: 0, connections: 0, logs: 0, stats: 0 });
    const [first] = await sql`select value from settings where key = 'mcp_panic_generation'`;
    expect(first?.value).toMatch(/^[a-f0-9-]{36}$/);

    await sql`update panic_state set encrypted_at = now() where id = 'singleton'`;
    const [locked] = await sql`select value from settings where key = 'mcp_panic_generation'`;
    expect(locked?.value).toBe(first?.value);

    await sql`update panic_state set is_encrypted = false where id = 'singleton'`;
    await sql`insert into mcp_connections values ('fresh-connection')`;
    await sql`update panic_state set is_encrypted = true, encrypted_at = now() where id = 'singleton'`;
    const [second] = await sql`select value from settings where key = 'mcp_panic_generation'`;
    expect(second?.value).not.toBe(first?.value);
    const [connections] = await sql`select count(*)::int as count from mcp_connections`;
    expect(connections?.count).toBe(0);

    await expect(sql.begin(async tx => {
      await tx`insert into mcp_connections values ('rolled-back')`;
      await tx`update panic_state set is_encrypted = false where id = 'singleton'`;
      await tx`update panic_state set is_encrypted = true where id = 'singleton'`;
      throw new Error('rollback');
    })).rejects.toThrow('rollback');
    const [generation] = await sql`select value from settings where key = 'mcp_panic_generation'`;
    expect(generation?.value).toBe(second?.value);
    const [afterRollback] = await sql`select count(*)::int as count from mcp_connections`;
    expect(afterRollback?.count).toBe(0);
  } finally {
    await sql.end();
    await control.unsafe(`drop schema if exists ${schemaName} cascade`);
    await control.end();
  }
});
