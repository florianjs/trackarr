import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import postgres from 'postgres';
import { expect, it, vi } from 'vitest';

const url = process.env.PAGES_TEST_DATABASE_URL;
const bumped = vi.hoisted(() => [] as string[]);
vi.mock('../server/utils/shoutbox', () => ({ bumpChannelVersion: async (id: string) => { bumped.push(id); } }));

it.skipIf(!url)('announces each visible torrent once, and nothing from a pause', async () => {
  const scoped = new URL(url!);
  expect(['localhost', '127.0.0.1']).toContain(scoped.hostname);
  const namespace = 'shout_releases_' + randomUUID().replaceAll('-', '');
  const sql = postgres(url!, { max: 1, onnotice: () => {} });
  let close: (() => Promise<void>) | undefined;
  try {
    await sql.unsafe('create schema ' + namespace);
    await sql.unsafe('set search_path to ' + namespace);
    await sql.unsafe(`
      create table settings (key text primary key, value text not null, updated_at timestamp default now());
      create table panic_state (id text primary key, is_encrypted boolean default false);
      create table users (id text primary key, is_admin boolean default false, created_at timestamp default now());
      create table torrents (id text primary key, name text, is_active boolean default true, is_approved boolean default true,
        approved_at timestamp, created_at timestamp default now());
      create table shout_channels (id text primary key);
      create table shout_messages (id text primary key, channel_id text references shout_channels(id) on delete cascade,
        user_id text not null references users(id), body text not null, created_at timestamp not null, deleted_at timestamp)`);
    const migration = await readFile(new URL('../server/db/migrations/0063_shout_releases.sql', import.meta.url), 'utf8');
    await sql.unsafe(migration);
    await sql.unsafe(migration);
    scoped.searchParams.set('options', '-c search_path=' + namespace);
    vi.stubEnv('DATABASE_URL', scoped.toString());
    vi.stubGlobal('createError', (error: unknown) => error);
    close = (await import('../server/db')).closeDatabase;
    const { announceReleases, getShoutReleases, lockShoutSettings, setShoutReleases } = await import('../server/utils/shoutReleases');

    const channel = randomUUID();
    await sql`insert into users values ('member', false, now() - interval '2 days'), ('new-admin', true, now()), ('admin', true, now() - interval '1 day')`;
    await sql`insert into shout_channels values (${channel})`;
    const setting = (key: string, value: string) => sql`insert into settings (key, value) values (${key}, ${value})
      on conflict (key) do update set value = excluded.value`;
    const add = (id: string, more: { approved?: boolean; active?: boolean; ago?: string } = {}) => sql`
      insert into torrents (id, name, is_active, is_approved, approved_at, created_at) values (${id}, ${'Release ' + id}, ${more.active ?? true},
        ${more.approved ?? true}, ${more.approved === false ? null : sql`now()::timestamp - ${more.ago ?? '0 seconds'}::interval`}, now()::timestamp - interval '3 days')`;
    const announced = async () => (await sql`select torrent_id from shout_messages order by created_at`).map((row) => row.torrent_id);
    // The session time zone of the test must not matter
    await sql`set timezone to 'UTC'`;

    await add('before');
    expect(await announceReleases()).toBe(0); // Off by default
    await setShoutReleases(channel);
    expect(await getShoutReleases()).toMatchObject({ channelId: channel });
    await add('pending', { approved: false });
    await add('withdrawn', { active: false });
    await add('first');
    // Two nodes at the same time
    const both = await Promise.all([announceReleases(), announceReleases()]);
    expect(both.reduce((sum, count) => sum + count)).toBe(1);
    expect(await announced()).toEqual(['first']);
    expect(await sql`select user_id, body from shout_messages`).toMatchObject([{ user_id: 'admin', body: 'New: Release first' }]);
    expect(bumped).toEqual([channel]);

    // Approved after moderation, removed from the chat, approved a second time
    await sql`update torrents set is_approved = true, approved_at = now() where id = 'pending'`;
    expect(await announceReleases()).toBe(1);
    await sql`update shout_messages set deleted_at = now()`;
    await sql`update torrents set approved_at = now()`;
    await sql`delete from torrents where id in ('before', 'withdrawn')`;
    expect(await announceReleases()).toBe(0);

    // Off, locked or without its channel: nothing is written, and nothing fails
    await add('later');
    await setting('shoutbox_enabled', 'false');
    expect(await announceReleases()).toBe(0);
    // Turned back on by an older app node, which does not move the start
    await setting('shoutbox_enabled', 'true');
    expect(await announceReleases()).toBe(0);
    await sql`insert into panic_state values ('state', true)`;
    await expect(announceReleases()).rejects.toMatchObject({ statusCode: 503 });
    await sql`delete from panic_state`;
    await setShoutReleases(randomUUID());
    expect(await announceReleases()).toBe(0);
    await setting('shoutbox_releases', 'not json');
    expect(await announceReleases()).toBe(0);

    // A change being saved holds the run back, which then follows it
    await setShoutReleases(channel);
    await new Promise((resolve) => setTimeout(resolve, 5));
    await add('during');
    const { db } = await import('../server/db');
    let run: Promise<number> | undefined;
    await db.transaction(async (tx) => {
      await lockShoutSettings(tx);
      run = announceReleases();
      await new Promise((resolve) => setTimeout(resolve, 150));
      await setShoutReleases(null, tx);
    });
    expect(await run).toBe(0);

    // Choosing a channel starts from now. A large batch comes in order, ten at a time
    await setShoutReleases(channel);
    expect(await announceReleases()).toBe(0);
    await sql`insert into torrents (id, name, approved_at) select 'bulk' || lpad(i::text, 2, '0'), 'Bulk', now() + i * interval '1 millisecond' from generate_series(1, 12) i`;
    expect(await announceReleases()).toBe(10);
    // Runs are a minute apart: the next one is dated after this one
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect([await announceReleases(), await announceReleases()]).toEqual([2, 0]);
    expect((await announced()).slice(2)).toEqual(Array.from({ length: 12 }, (_, i) => 'bulk' + String(i + 1).padStart(2, '0')));

    // The announcement goes away with its torrent
    await sql`delete from torrents where id = 'bulk01'`;
    expect(await announced()).not.toContain('bulk01');
  } finally {
    await close?.();
    await sql.unsafe(`drop schema if exists ${namespace} cascade`);
    await sql.end();
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  }
});
