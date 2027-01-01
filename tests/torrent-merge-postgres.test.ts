import { randomUUID } from 'node:crypto';
import { and, desc, eq, ilike, sql as raw } from 'drizzle-orm';
import postgres from 'postgres';
import { expect, it, vi } from 'vitest';

const url = process.env.PAGES_TEST_DATABASE_URL;

it.skipIf(!url)('merges releases into one row, and splits them again', async () => {
  const scoped = new URL(url!);
  expect(['localhost', '127.0.0.1']).toContain(scoped.hostname);
  const namespace = 'torrent_merge_' + randomUUID().replaceAll('-', '');
  const sql = postgres(url!, { max: 1, onnotice: () => {} });
  let close: (() => Promise<void>) | undefined;
  vi.stubGlobal('createError', (e: { message: string }) => Object.assign(new Error(e.message), e));
  try {
    await sql.unsafe('create schema ' + namespace);
    await sql.unsafe('set search_path to ' + namespace);
    await sql.unsafe(`
      create table roles (id text primary key, can_merge_torrents boolean not null default false);
      create table torrents (id text primary key, info_hash text, name text, is_active boolean default true,
        is_approved boolean default true, merge_group text, created_at timestamp);
      insert into roles values ('plain', false), ('curator', true);
      insert into torrents (id, info_hash, name, created_at) values
        ('1', 'h1', 'Film 1080p', '2026-01-01'), ('2', 'h2', 'Film 2160p', '2026-01-02'),
        ('3', 'h3', 'Film 720p', '2026-01-03'), ('4', 'h4', 'Other', '2026-01-04');
      insert into torrents (id, info_hash, name, created_at, is_approved) values ('5', 'h5', 'Film pending', '2026-01-05', false)`);
    scoped.searchParams.set('options', '-c search_path=' + namespace);
    vi.stubEnv('DATABASE_URL', scoped.toString());
    close = (await import('../server/db')).closeDatabase;
    const { db, schema: { torrents: t } } = await import('../server/db');
    const { canMergeTorrents, mergeTorrents, unmergeTorrents } = await import('../server/utils/mergeTorrents');
    const { catalogCounts, mergedOnce } = await import('../server/utils/catalogPage');

    // Off by default, on for the chosen role, always for staff
    expect(await Promise.all([null, 'plain', 'curator'].map(roleId => canMergeTorrents({ id: 'member', roleId }))
      .concat(canMergeTorrents({ id: 'staff', roleId: null, isModerator: true })))).toEqual([false, false, true, true]);

    const list = async (filter = raw`true`) => {
      const where = and(eq(t.isActive, true), filter);
      return (await db.select({ id: t.id }).from(t).where(and(where, mergedOnce(where))).orderBy(desc(t.createdAt))).map(r => r.id);
    };
    expect(await list()).toEqual(['5', '4', '3', '2', '1']);

    expect(await mergeTorrents(['h1', 'h2'], 'h1')).toBe(2);
    expect(await list()).toEqual(['5', '4', '3', '1']);
    expect(await catalogCounts(undefined)).toEqual({ total: 5, rows: 4 });
    expect(await catalogCounts(eq(t.isApproved, true))).toEqual({ total: 4, rows: 3 });
    expect(await catalogCounts(ilike(t.name, '%2160p%'))).toEqual({ total: 1, rows: 1 });
    // The main release does not match: another version stands for the group
    expect(await list(ilike(t.name, '%2160p%'))).toEqual(['2']);

    // A group joins whole, under the new main release
    expect(await mergeTorrents(['h3', 'h1'], 'h3')).toBe(3);
    expect(await list()).toEqual(['5', '4', '3']);
    expect(await catalogCounts(undefined)).toEqual({ total: 5, rows: 3 });

    await expect(mergeTorrents(['h4', 'h5'], 'h4')).rejects.toMatchObject({ statusCode: 400 });
    await expect(mergeTorrents(['h4', 'gone'], 'h4')).rejects.toMatchObject({ statusCode: 400 });

    // The main release is deleted: the newest one left takes its place
    await sql`delete from torrents where id = '3'`;
    expect(await list()).toEqual(['5', '4', '2']);

    expect(await unmergeTorrents(['h2'])).toBe(2);
    expect(await unmergeTorrents(['h2'])).toBe(0);
    expect(await list()).toEqual(['5', '4', '2', '1']);
    expect(await catalogCounts(undefined)).toEqual({ total: 4, rows: 4 });
  } finally {
    await close?.();
    await sql.unsafe('drop schema if exists ' + namespace + ' cascade');
    await sql.end();
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  }
});
