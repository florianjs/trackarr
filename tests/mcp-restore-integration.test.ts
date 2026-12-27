import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import postgres from 'postgres';
import { expect, it } from 'vitest';

const databaseUrl = process.env.ARTWORK_TEST_DATABASE_URL;

it.skipIf(!databaseUrl)('drops restored REST state while preserving API policy', async () => {
  const url = new URL(databaseUrl!);
  expect(['localhost', '127.0.0.1']).toContain(url.hostname);
  const database = 'mcp_restore_' + randomUUID().replaceAll('-', '');
  const control = postgres(url.href, { max: 1 });
  url.pathname = '/' + database;
  const backup = postgres(url.href, { max: 1 });
  const reset = await readFile('scripts/db-reset-rest-api.sql', 'utf8');

  try {
    await control`create database ${control(database)}`;
    await backup.unsafe(`
      create table settings (key text primary key, value text not null, updated_at timestamptz not null default now());
      create table users (id text primary key);
      insert into settings (key, value) values ('mcp_settings', '{"apiEnabled":true}');
      insert into users values ('member');
    `);
    // A snapshot taken before the API existed needs no changes.
    await backup.unsafe(reset);
    expect(await backup`select key, value from settings`).toEqual([{ key: 'mcp_settings', value: '{"apiEnabled":true}' }]);

    await backup.unsafe(`
      create table mcp_oauth_records (key text primary key);
      create table mcp_connections (id text primary key);
      create table mcp_activity_logs (id text primary key);
      create table mcp_activity_stats (user_id text primary key);
      create table mcp_blocked_accounts (user_id text primary key);
      insert into settings (key, value) values ('mcp_panic_generation', 'snapshot');
      insert into mcp_oauth_records values ('expired-authorization');
      insert into mcp_connections values ('previous-client');
      insert into mcp_activity_logs values ('old-entry');
      insert into mcp_activity_stats values ('member');
      insert into mcp_blocked_accounts values ('member');
    `);
    await backup.unsafe(reset);
    const [counts] = await backup`
      select (select count(*)::int from mcp_oauth_records) as records,
             (select count(*)::int from mcp_connections) as connections,
             (select count(*)::int from mcp_activity_logs) as logs,
             (select count(*)::int from mcp_activity_stats) as stats
    `;
    expect(counts).toEqual({ records: 0, connections: 0, logs: 0, stats: 0 });
    expect(await backup`select user_id from mcp_blocked_accounts`).toEqual([{ user_id: 'member' }]);
    expect(await backup`select id from users`).toEqual([{ id: 'member' }]);
    expect(await backup`select value from settings where key = 'mcp_settings'`).toEqual([{ value: '{"apiEnabled":true}' }]);
    const [generation] = await backup`select value from settings where key = 'mcp_panic_generation'`;
    expect(generation?.value).toMatch(/^[a-f0-9-]{36}$/);
  } finally {
    await backup.end();
    await control`drop database if exists ${control(database)} with (force)`;
    await control.end();
  }
});
