import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import postgres from 'postgres';
import { expect, it, vi } from 'vitest';

const url = process.env.PAGES_TEST_DATABASE_URL;

vi.mock('../server/utils/settings', async (original) => ({
  ...await original<typeof import('../server/utils/settings')>(),
  getFreeleechStateFresh: async () => ({ enabled: false, until: null, active: globalFreeleech }),
  getSetting: async () => '24',
}));
let globalFreeleech = false;

it.skipIf(!url)('spends, expires and grants freeleech tokens', async () => {
  const scoped = new URL(url!);
  expect(['localhost', '127.0.0.1']).toContain(scoped.hostname);
  const namespace = 'freeleech_tokens_' + randomUUID().replaceAll('-', '');
  const sql = postgres(url!, { max: 1, onnotice: () => {} });
  let close: (() => Promise<void>) | undefined;
  try {
    await sql.unsafe('create schema ' + namespace);
    await sql.unsafe('set search_path to ' + namespace);
    await sql.unsafe(`
      create table users (id text primary key, username text, is_banned boolean not null default false,
        payment_pending boolean not null default false, reserved_until bigint);
      create table torrents (id text primary key, info_hash text unique, name text, uploader_id text,
        is_approved boolean default true, is_active boolean default true);
      insert into users (id, is_banned, payment_pending) values
        ('a', false, false), ('b', false, false), ('banned', true, false), ('unpaid', false, true);
      insert into torrents values ('t', 'hash', 'Release', 'b', true, true), ('p', 'pending', 'Pending', 'b', false, true)`);
    // Every guarded migration runs again at each start
    const migration = await readFile('server/db/migrations/0069_freeleech_tokens.sql', 'utf8');
    await sql.unsafe(migration);
    await sql.unsafe(migration);
    scoped.searchParams.set('options', '-c search_path=' + namespace);
    vi.stubEnv('DATABASE_URL', scoped.toString());
    vi.stubGlobal('createError', (error: unknown) => error);
    const { db, closeDatabase } = await import('../server/db');
    close = closeDatabase;
    const { changeFreeleechTokens, memberTokens, spendFreeleechToken, tokenExtras } = await import('../server/utils/freeleechTokens');
    const { giveTokensToAll } = await import('../server/utils/adminTokenGrant');
    const torrentTokenState = async (userId: string, id: string) => {
      const row = await db.query.torrents.findFirst({
        where: (t, { eq }) => eq(t.id, id), columns: { id: true }, extras: tokenExtras,
      }).prepare('token_state').execute({ userId });
      return { balance: row?.tokenBalance, expiresAt: row?.tokenUntil };
    };
    const member = { id: 'a', isAdmin: false, isModerator: false };
    const balance = async (id = 'a') => (await sql`select freeleech_tokens from users where id = ${id}`)[0]!.freeleech_tokens;
    const lines = async () => Number((await sql`select count(*) from freeleech_token_transactions where user_id = 'a'`)[0]!.count);

    await expect(spendFreeleechToken(member, 'hash')).rejects.toMatchObject({ statusCode: 400 });
    expect(await sql`select * from freeleech_token_uses`).toHaveLength(0);

    // Banned and unpaid accounts get nothing
    expect(await giveTokensToAll(3, 'Party (by Admin)')).toBe(2);
    expect([await balance('a'), await balance('b'), await balance('banned'), await balance('unpaid')]).toEqual([3, 3, 0, 0]);

    globalFreeleech = true;
    await expect(spendFreeleechToken(member, 'hash')).rejects.toMatchObject({ statusCode: 409 });
    globalFreeleech = false;
    await expect(spendFreeleechToken(member, 'pending')).rejects.toMatchObject({ statusCode: 404 });

    // A double click costs one token
    const now = Date.now();
    const clicks = await Promise.allSettled([1, 2, 3].map(() => spendFreeleechToken(member, 'hash', now)));
    expect(clicks.filter((click) => click.status === 'fulfilled')).toHaveLength(1);
    expect(await balance()).toBe(2);
    expect(await lines()).toBe(2);
    expect(await torrentTokenState('a', 't')).toEqual({ balance: 2, expiresAt: now + 24 * 3_600_000 });
    expect(await torrentTokenState('b', 't')).toEqual({ balance: 3, expiresAt: null });
    expect(await memberTokens('a')).toMatchObject({ balance: 2, hours: 24, active: [{ infoHash: 'hash' }] });

    // Once over, the same torrent can take another one
    await sql`update freeleech_token_uses set expires_at = ${now - 1}`;
    expect((await torrentTokenState('a', 't')).expiresAt).toBe(now - 1);
    expect((await spendFreeleechToken(member, 'hash')).balance).toBe(1);
    expect(await sql`select * from freeleech_token_uses`).toHaveLength(1);

    // Staff cannot take more than the member has
    await expect(db.transaction((tx) => changeFreeleechTokens(tx, { userId: 'a', amount: -2, type: 'admin' })))
      .rejects.toMatchObject({ statusCode: 400 });
    expect(await balance()).toBe(1);
    expect(await lines()).toBe(3);
  } finally {
    await close?.();
    await sql.unsafe(`drop schema if exists ${namespace} cascade`);
    await sql.end();
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  }
});
