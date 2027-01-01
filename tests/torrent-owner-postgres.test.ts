import { randomUUID } from 'node:crypto';
import postgres from 'postgres';
import { expect, it, vi } from 'vitest';

const url = process.env.PAGES_TEST_DATABASE_URL;

it.skipIf(!url)('moves a torrent to another member and recounts their automatic roles', async () => {
  const scoped = new URL(url!);
  expect(['localhost', '127.0.0.1']).toContain(scoped.hostname);
  const namespace = 'torrent_owner_' + randomUUID().replaceAll('-', '');
  const sql = postgres(url!, { max: 1, onnotice: () => {} });
  let close: (() => Promise<void>) | undefined;
  try {
    await sql.unsafe('create schema ' + namespace);
    await sql.unsafe('set search_path to ' + namespace);
    await sql.unsafe(`
      create table panic_state (id text primary key, is_encrypted boolean default false);
      create table roles (id text primary key, priority int default 0, min_uploads int default 0, min_gib int default 0);
      create table users (id text primary key, username text unique, is_banned boolean default false,
        role_id text references roles(id), role_manual boolean default false, default_role_id text);
      create table torrents (id text primary key, info_hash text unique, name text, size bigint default 1,
        is_approved boolean default true, uploader_id text references users(id));
      create table federation_sources (id text primary key, torrent_id text);
      insert into roles (id, min_uploads) values ('uploader', 1);
      insert into users (id, username, is_banned, role_id, role_manual) values
        ('a', 'Alice', false, 'uploader', false), ('b', 'Bob', false, null, false), ('c', 'Chosen', false, null, true),
        ('x', 'Banned', true, null, false);
      insert into torrents (id, info_hash, name, uploader_id) values
        ('t', 'hash', 'Release', 'a'), ('orphan', 'orphan', 'Orphan', null), ('imported', 'imported', 'Imported', null);
      insert into federation_sources values ('s', 'imported')`);
    scoped.searchParams.set('options', '-c search_path=' + namespace);
    vi.stubEnv('DATABASE_URL', scoped.toString());
    vi.stubGlobal('createError', (error: unknown) => error);
    close = (await import('../server/db')).closeDatabase;
    const { transferTorrents: transfer } = await import('../server/utils/torrentOwner');
    const { ownedOrStaff } = await import('../server/utils/torrentWriter');
    const recorded: string[] = [];
    const record: Parameters<typeof transfer>[2] = async (_tx, changes) => {
      for (const { from, to } of changes) recorded.push(`${from?.id ?? '-'}>${to.id}`);
    };
    const transferTorrent = async (hash: string, target: Parameters<typeof transfer>[1]) =>
      (await transfer(hash, target, record)).transfers[0];
    const { db, schema } = await import('../server/db');
    const { and, eq } = await import('drizzle-orm');
    const to = (username: string) => ({ by: 'username' as const, username });
    const owner = async (id: string) => (await sql`select uploader_id from torrents where id = ${id}`)[0]!.uploader_id;
    const roles = async () => Object.fromEntries((await sql`select id, role_id from users`).map((row) => [row.id, row.role_id]));

    expect(await transferTorrent('hash', to('BOB'))).toEqual({
      infoHash: 'hash', name: 'Release', from: { id: 'a', username: 'Alice' }, to: { id: 'b', username: 'Bob' },
    });
    expect(await owner('t')).toBe('b');
    expect(await roles()).toEqual({ a: null, b: 'uploader', c: null, x: null });

    // A write that was allowed before the transfer finds nothing left to change
    const rename = (user: Parameters<typeof ownedOrStaff>[0]) => db.update(schema.torrents).set({ name: 'Renamed' })
      .where(and(eq(schema.torrents.id, 't'), ownedOrStaff(user))).returning({ id: schema.torrents.id });
    expect(await rename({ id: 'a' })).toEqual([]);
    expect(await rename({ id: 'b' })).toHaveLength(1);
    expect(await rename({ id: 'a', isModerator: true })).toHaveLength(1);

    expect(recorded).toEqual(['a>b']);

    // Without its admin log entry, the transfer is cancelled, roles included
    await expect(transfer('hash', to('alice'), async () => { throw new Error('log unavailable'); })).rejects.toThrow('log unavailable');
    expect(await owner('t')).toBe('b');
    expect(await roles()).toMatchObject({ a: null, b: 'uploader' });

    // Nothing moves when the transfer is refused
    await expect(transferTorrent('hash', to('bob'))).rejects.toMatchObject({ statusCode: 409 });
    await expect(transferTorrent('hash', to('banned'))).rejects.toMatchObject({ statusCode: 400 });
    await expect(transferTorrent('hash', to('nobody'))).rejects.toMatchObject({ statusCode: 404 });
    await expect(transferTorrent('missing', to('alice'))).rejects.toMatchObject({ statusCode: 404 });
    await expect(transferTorrent('imported', to('alice'))).rejects.toMatchObject({ statusCode: 409 });
    expect(await owner('t')).toBe('b');
    expect(await owner('imported')).toBeNull();

    // No previous owner, and a role given by hand stays as it is
    expect(await transferTorrent('orphan', { by: 'id', id: 'c' })).toMatchObject({ from: null, to: { id: 'c' } });
    expect((await roles()).c).toBeNull();

    // Opposite transfers at the same time
    await Promise.all([transferTorrent('hash', to('chosen')), transferTorrent('orphan', to('bob'))]);
    expect([await owner('t'), await owner('orphan')]).toEqual(['c', 'b']);

    const batch = ['hash', 'orphan', 'imported'];
    await expect(transfer([...batch, 'missing'], to('alice'), record)).rejects.toMatchObject({ statusCode: 404 });
    await expect(transfer(batch, to('banned'), record)).rejects.toMatchObject({ statusCode: 400 });
    await expect(transfer(batch, to('alice'), async () => { throw new Error('audit failed'); })).rejects.toThrow('audit failed');
    expect([await owner('t'), await owner('orphan')]).toEqual(['c', 'b']);
    expect(await roles()).toMatchObject({ a: null, b: 'uploader' });

    recorded.length = 0;
    const moved = await transfer(batch, to('alice'), record);
    expect(moved.skipped).toBe(1);
    expect(moved.transfers.map(row => row.infoHash).sort()).toEqual(['hash', 'orphan']);
    expect(recorded.sort()).toEqual(['b>a', 'c>a']);
    expect([await owner('t'), await owner('orphan'), await owner('imported')]).toEqual(['a', 'a', null]);
    expect(await roles()).toMatchObject({ a: 'uploader', b: null, c: null });
    expect(await transfer(batch, to('alice'), record)).toMatchObject({ transfers: [], skipped: 3 });
    expect(recorded).toHaveLength(2);

    await transferTorrent('hash', to('chosen'));
    expect(await transfer(batch, to('chosen'), record)).toMatchObject({ transfers: [{ infoHash: 'orphan' }], skipped: 2 });

    await sql`insert into panic_state values ('state', true)`;
    await expect(transferTorrent('hash', to('alice'))).rejects.toMatchObject({ statusCode: 503 });
    expect(await owner('t')).toBe('c');
  } finally {
    await close?.();
    await sql.unsafe(`drop schema if exists ${namespace} cascade`);
    await sql.end();
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  }
}, 30_000);
