import { randomUUID } from 'node:crypto';
import postgres from 'postgres';
import { expect, it, vi } from 'vitest';

const url = process.env.PAGES_TEST_DATABASE_URL;

it.skipIf(!url)('keeps the sign-up role as the floor of the automatic rules', async () => {
  const scoped = new URL(url!);
  expect(['localhost', '127.0.0.1']).toContain(scoped.hostname);
  const namespace = 'default_role_' + randomUUID().replaceAll('-', '');
  const sql = postgres(url!, { max: 1, onnotice: () => {} });
  let close: (() => Promise<void>) | undefined;
  try {
    await sql.unsafe('create schema ' + namespace);
    await sql.unsafe('set search_path to ' + namespace);
    await sql.unsafe(`
      create table settings (key text primary key, value text not null, updated_at timestamp default now());
      create table roles (id text primary key, priority int default 0, min_uploads int default 0, min_gib int default 0);
      create table users (id text primary key, role_id text, role_manual boolean default false, default_role_id text);
      create table torrents (id text primary key, size bigint default 1, is_approved boolean default true, uploader_id text);
      insert into roles (id, min_uploads) values ('newbie', 0), ('uploader', 2), ('vip', 0);
      insert into users (id, role_id, role_manual, default_role_id) values
        ('fresh', 'newbie', false, 'newbie'), ('one', 'newbie', false, 'newbie'), ('two', 'newbie', false, 'newbie'),
        ('old', null, false, null), ('chosen', 'vip', true, 'newbie');
      insert into torrents (id, uploader_id) values ('1', 'one'), ('2', 'two'), ('3', 'two'), ('4', 'old'), ('5', 'chosen'), ('6', 'chosen')`);
    scoped.searchParams.set('options', '-c search_path=' + namespace);
    vi.stubEnv('DATABASE_URL', scoped.toString());
    close = (await import('../server/db')).closeDatabase;
    const { db } = await import('../server/db');
    const { getDefaultRoleId, refreshMemberRoles } = await import('../server/utils/memberRoles');
    const roles = async () => Object.fromEntries((await sql`select id, role_id from users`).map((row) => [row.id, row.role_id]));

    // One upload is below the rule: the sign-up role stays, an older member gets nothing
    await db.transaction((tx) => refreshMemberRoles(tx, ['one', 'two', 'old', 'chosen']));
    const expected = { fresh: 'newbie', one: 'newbie', two: 'uploader', old: null, chosen: 'vip' };
    expect(await roles()).toEqual(expected);
    await db.transaction((tx) => refreshMemberRoles(tx));
    expect(await roles()).toEqual(expected);

    // Below the rule again: back to the sign-up role, not to no role
    await sql`delete from torrents where id = '3'`;
    await db.transaction((tx) => refreshMemberRoles(tx, ['two']));
    expect((await roles()).two).toBe('newbie');

    expect(await getDefaultRoleId(db)).toBeNull();
    await sql`insert into settings (key, value) values ('default_role', 'newbie')`;
    expect(await getDefaultRoleId(db)).toBe('newbie');
    await sql`update settings set value = 'gone'`;
    expect(await getDefaultRoleId(db)).toBeNull();
    await sql`update settings set value = ''`;
    expect(await getDefaultRoleId(db)).toBeNull();
  } finally {
    await close?.();
    await sql.unsafe('drop schema if exists ' + namespace + ' cascade');
    await sql.end();
    vi.unstubAllEnvs();
  }
});
