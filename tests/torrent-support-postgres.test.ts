import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import postgres from 'postgres';
import { expect, it, vi } from 'vitest';

const url = process.env.PAGES_TEST_DATABASE_URL;
let enabled = true;
vi.mock('../server/utils/settings', () => ({ getBonusSettings: async () => ({ enabled }) }));

it.skipIf(!url)('counts distinct thanks and transfers points to the displayed uploader atomically', async () => {
  const scoped = new URL(url!);
  expect(['localhost', '127.0.0.1']).toContain(scoped.hostname);
  const namespace = 'torrent_support_' + randomUUID().replaceAll('-', '');
  const sql = postgres(url!, { max: 1, onnotice: () => {} });
  let close: (() => Promise<void>) | undefined;
  try {
    await sql.unsafe('create schema ' + namespace);
    await sql.unsafe('set search_path to ' + namespace);
    await sql.unsafe(`
      create table users (id text primary key, bonus_points float8, is_banned boolean default false, payment_pending boolean default false);
      create table torrents (id text primary key, info_hash text, name text, uploader_id text, is_active boolean, is_approved boolean);
      create table bonus_transactions (id text primary key, user_id text, amount float8, type text, ref_id text, description text, created_at timestamp);
      insert into users (id, bonus_points) values ('a', 10.5), ('b', 0), ('c', 0);
      insert into torrents values
        ('t', 'hash', 'Release', 'b', true, true), ('u', 'other', 'Other', 'a', true, true),
        ('p', 'pending', 'Pending', 'b', true, false), ('i', 'inactive', 'Inactive', 'b', false, true),
        ('f', 'import', 'Imported', null, true, true)`);
    const migration = await readFile('server/db/migrations/0073_torrent_thanks.sql', 'utf8');
    await sql.unsafe(migration);
    await sql.unsafe(migration);
    scoped.searchParams.set('options', '-c search_path=' + namespace);
    vi.stubEnv('DATABASE_URL', scoped.toString());
    vi.stubGlobal('createError', (error: unknown) => error);
    const { db, closeDatabase } = await import('../server/db');
    close = closeDatabase;
    const { donateToUploader: donate, thankUploader: thank, thanksSummary } = await import('../server/utils/torrentSupport');
    const detail = db.query.torrents.findFirst({
      columns: { id: true }, where: (t, { eq }) => eq(t.id, 't'),
      extras: (t) => ({ thanks: thanksSummary(t.id) }),
    }).prepare('support_detail');
    const balances = async () => (await sql`select bonus_points from users order by id`).map(row => row.bonus_points);

    for (const [hash, uploader, statusCode] of [
      ['pending', 'b', 404], ['inactive', 'b', 404], ['missing', 'b', 404],
      ['import', 'b', 409], ['hash', 'c', 409], ['other', 'a', 400],
    ] as const) {
      await expect(thank(hash, 'a', uploader)).rejects.toMatchObject({ statusCode });
      await expect(donate(hash, 'a', uploader, 1)).rejects.toMatchObject({ statusCode });
    }

    enabled = false;
    await expect(donate('hash', 'a', 'b', 2)).rejects.toMatchObject({ statusCode: 403 });
    expect((await detail.execute({ userId: 'a' }))?.thanks).toEqual({ mine: false, count: 0 });
    await Promise.all([1, 2, 3].map(() => thank('hash', 'a', 'b')));
    expect((await detail.execute({ userId: 'a' }))?.thanks).toEqual({ mine: true, count: 1 });
    expect((await detail.execute({ userId: 'b' }))?.thanks).toEqual({ mine: false, count: 1 });
    expect(await thank('hash', 'c', 'b')).toEqual({ mine: true, count: 2 });
    enabled = true;

    for (const amount of [-1, 0, 1.5, 1_000_001, NaN, Infinity, 11]) {
      await expect(donate('hash', 'a', 'b', amount)).rejects.toMatchObject({ statusCode: 400 });
    }
    await sql`update users set is_banned = true where id = 'b'`;
    await expect(donate('hash', 'a', 'b', 1)).rejects.toMatchObject({ statusCode: 403 });
    await sql`update users set is_banned = false where id = 'b'`;
    expect(await balances()).toEqual([10.5, 0, 0]);
    expect(await sql`select * from bonus_transactions`).toHaveLength(0);

    const attempts = await Promise.allSettled([1, 2].map(() => donate('hash', 'a', 'b', 7)));
    expect(attempts.filter(result => result.status === 'fulfilled')).toHaveLength(1);
    expect(await balances()).toEqual([3.5, 7, 0]);
    expect(await sql`select user_id, amount, type, ref_id from bonus_transactions order by user_id`).toEqual([
      { user_id: 'a', amount: -7, type: 'donation_sent', ref_id: 't' },
      { user_id: 'b', amount: 7, type: 'donation_received', ref_id: 't' },
    ]);
    await Promise.all([donate('hash', 'a', 'b', 1), donate('other', 'b', 'a', 1)]);
    expect(await balances()).toEqual([3.5, 7, 0]);

    // Even a failure after the debit must roll back both balances and ledger entries.
    await sql`alter table bonus_transactions add constraint fail_credit check (amount <> 2)`;
    await expect(donate('hash', 'a', 'b', 2)).rejects.toThrow();
    expect(await balances()).toEqual([3.5, 7, 0]);
    expect(await sql`select * from bonus_transactions`).toHaveLength(6);
    await sql`delete from torrents where id = 't'`;
    expect(await sql`select * from torrent_thanks`).toHaveLength(0);

    // Refunds take the account locks in the order donations do, whoever gave first.
    await sql`create table bounty_contributions (id text primary key, bounty_id text, user_id text, amount float8, created_at timestamp)`;
    await sql`insert into bounty_contributions values ('1', 'bounty', 'c', 3), ('2', 'bounty', 'a', 4), ('3', 'bounty', 'b', 5)`;
    const { refundContributions } = await import('../server/utils/bounties');
    await db.transaction(tx => refundContributions(tx, { id: 'bounty', title: 'Bounty' }));
    expect((await sql`select user_id from bonus_transactions where type = 'bounty_refund' order by ctid`).map(row => row.user_id))
      .toEqual(['a', 'b', 'c']);
    expect(await balances()).toEqual([7.5, 12, 3]);
  } finally {
    await close?.();
    await sql.unsafe('drop schema if exists ' + namespace + ' cascade');
    await sql.end();
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  }
});
