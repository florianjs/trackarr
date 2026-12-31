import { randomUUID } from 'node:crypto';
import postgres from 'postgres';
import { expect, it, vi } from 'vitest';

const url = process.env.PAGES_TEST_DATABASE_URL;

it.skipIf(!url)('closes an expired unpaid Nano invoice after a last chain read, keeps its amount a week, then purges the account', async () => {
  const scoped = new URL(url!);
  expect(['localhost', '127.0.0.1']).toContain(scoped.hostname);
  const namespace = 'paid_registration_' + randomUUID().replaceAll('-', '');
  const sql = postgres(url!, { max: 1, onnotice: () => {} });
  let close: (() => Promise<void>) | undefined;
  try {
    await sql.unsafe('create schema ' + namespace);
    await sql.unsafe('set search_path to ' + namespace);
    await sql.unsafe(`
      create table users (id text primary key, payment_pending boolean not null default false,
        reserved_until bigint, created_at timestamp not null default now());
      create table invitations (id text primary key, used_by text references users(id), used_at timestamp);
      create table registration_payments (id text primary key,
        user_id text not null references users(id) on delete cascade, currency text not null,
        address text not null, btc_index integer, xmr_index integer, sol_reference text,
        amount text not null, received text not null default '0', unconfirmed text not null default '0',
        status text not null default 'pending', txids text[] not null default array[]::text[],
        approved_by text, created_at timestamp not null default now(), checked_at timestamp, paid_at timestamp);
      create unique index registration_payments_open_idx on registration_payments (user_id, currency)
        where status in ('pending', 'confirming');
      insert into users (id, payment_pending, created_at) values
        ('old', true, now() - interval '10 days'),
        ('young', true, now() - interval '1 day'),
        ('paying', true, now() - interval '10 days'),
        ('late', true, now() - interval '10 days'),
        ('active', false, now() - interval '1 day');
      insert into invitations values ('i', 'old', now() - interval '10 days');
      insert into registration_payments (id, user_id, currency, address, amount, created_at, checked_at) values
        ('n-old', 'old', 'xno', 'nano_x', '1000', now() - interval '10 days', now()),
        ('n-young', 'young', 'xno', 'nano_x', '2000', now() - interval '1 day', now()),
        ('n-paying', 'paying', 'xno', 'nano_x', '3000', now() - interval '10 days', now()),
        ('n-late', 'late', 'xno', 'nano_x', '4000', now() - interval '10 days', now());
      insert into registration_payments (id, user_id, currency, address, amount, unconfirmed, status, created_at) values
        ('b-paying', 'paying', 'btc', 'bc1x', '5000', '5000', 'confirming', now() - interval '10 days')`);
    scoped.searchParams.set('options', '-c search_path=' + namespace);
    vi.stubEnv('DATABASE_URL', scoped.toString());
    vi.stubGlobal('createError', (error: unknown) => error);
    // The chain, as the purge's last read and a payment check see it
    let chain = async (_amount: bigint) => ({ confirmed: 0n, unconfirmed: 0n, txids: [] as string[] });
    vi.doMock('../server/utils/payments/xno', async (original) => ({
      ...(await original<typeof import('../server/utils/payments/xno')>()),
      checkNanoPayment: (_rpc: string, _address: string, amount: bigint) => chain(amount),
    }));
    vi.doMock('../server/tracker/client', () => ({ invalidateTrackerUsers: () => {} }));
    close = (await import('../server/db')).closeDatabase;
    const { purgeUnpaidAccounts, listOpenInvoices, openInvoice, refreshInvoice } = await import(
      '../server/utils/payments/invoices'
    );
    const { parsePaidRegistration } = await import('../shared/utils/paidRegistration');
    const status = async (id: string) =>
      (await sql`select status from registration_payments where id = ${id}`)[0]?.status;
    const userIds = async () => (await sql`select id from users order by id`).map((row) => row.id);

    // An account approved after the endpoint read it gets no Nano invoice
    const nano = parsePaidRegistration({
      enabled: true,
      xno: { enabled: true, price: '2', address: 'nano_3t6k35gi95xu6tergt6p69ck76ogmitsa8mnijtpxm9fkcm736xtoncuohr3' },
    });
    await expect(openInvoice('active', 'xno', nano)).rejects.toMatchObject({ statusCode: 400 });
    expect((await sql`select count(*)::int as n from registration_payments where user_id = 'active'`)[0]!.n).toBe(0);

    // Without the settings to read the chain once more, no Nano invoice is closed
    expect(await purgeUnpaidAccounts(7)).toBe(0);
    expect(await status('n-old')).toBe('pending');

    // A payment check read this invoice while it was open, and is still on the chain
    const lateSnapshot = (await listOpenInvoices()).find((invoice) => invoice.id === 'n-late')!;

    // A routine check stamped checked_at just now: the expired account is not
    // deleted, but its unpaid Nano invoice is closed so that the week starts
    expect(await purgeUnpaidAccounts(7, [], nano)).toBe(0);
    expect(await status('n-old')).toBe('cancelled');
    expect(await status('n-late')).toBe('cancelled');
    expect(await userIds()).toEqual(['active', 'late', 'old', 'paying', 'young']);

    // That check now stores the payment it read: the closed invoice still
    // reserves its amount, so the payment counts and the account is unlocked
    chain = async (amount) =>
      amount === 4000n ? { confirmed: 4000n, unconfirmed: 0n, txids: ['B'.repeat(64)] } : { confirmed: 0n, unconfirmed: 0n, txids: [] };
    expect((await refreshInvoice(lateSnapshot, nano)).status).toBe('paid');
    expect(await status('n-late')).toBe('paid');
    expect((await sql`select payment_pending from users where id = 'late'`)[0]!.payment_pending).toBe(false);
    // A reading with nothing in it never reopens a closed invoice
    const oldSnapshot = { ...lateSnapshot, id: 'n-old', userId: 'old', amount: '1000', status: 'pending' as const };
    expect((await refreshInvoice(oldSnapshot, nano)).status).toBe('cancelled');
    // Not expired yet, or money on the way: the Nano invoice stays open
    expect(await status('n-young')).toBe('pending');
    expect(await status('n-paying')).toBe('pending');
    expect((await listOpenInvoices()).map((invoice) => invoice.id).sort()).toEqual(['b-paying', 'n-paying', 'n-young']);

    // Within the week the closed invoice still reserves its amount
    expect(await purgeUnpaidAccounts(7, [], nano)).toBe(0);
    expect(await userIds()).toEqual(['active', 'late', 'old', 'paying', 'young']);

    // Once the week after the closure is over, the account goes and its invite is free again
    await sql`update registration_payments set checked_at = now() - interval '8 days' where id = 'n-old'`;
    expect(await purgeUnpaidAccounts(7, [], nano)).toBe(1);
    expect(await userIds()).toEqual(['active', 'late', 'paying', 'young']);
    expect((await sql`select used_by from invitations where id = 'i'`)[0]!.used_by).toBeNull();

    // A failed check this cycle protects the account, its Nano invoice included
    await sql`update users set created_at = now() - interval '10 days' where id = 'young'`;
    await sql`update registration_payments set created_at = now() - interval '10 days' where id = 'n-young'`;
    expect(await purgeUnpaidAccounts(7, ['young'], nano)).toBe(0);
    expect(await status('n-young')).toBe('pending');

    // Money that arrived after this cycle's check, or a failed last read, keeps it open too
    chain = async (amount) =>
      amount === 2000n ? { confirmed: 0n, unconfirmed: 2000n, txids: ['C'.repeat(64)] } : { confirmed: 0n, unconfirmed: 0n, txids: [] };
    expect(await purgeUnpaidAccounts(7, [], nano)).toBe(0);
    expect(await status('n-young')).toBe('pending');
    chain = async () => {
      throw new Error('node down');
    };
    expect(await purgeUnpaidAccounts(7, [], nano)).toBe(0);
    expect(await status('n-young')).toBe('pending');

    // Nothing on the chain: now it is closed
    chain = async () => ({ confirmed: 0n, unconfirmed: 0n, txids: [] });
    expect(await purgeUnpaidAccounts(7, [], nano)).toBe(0);
    expect(await status('n-young')).toBe('cancelled');

    // A closed invoice whose payment shows up after the account opened a new
    // Nano invoice: only one can be open, so the one with money on it takes
    // the place of the new one, and its confirmation unlocks the account
    await sql`insert into users (id, payment_pending, created_at) values
      ('retry', true, now() - interval '10 days'), ('both', true, now() - interval '10 days')`;
    await sql`insert into registration_payments (id, user_id, currency, address, amount, created_at, checked_at) values
      ('n-retry', 'retry', 'xno', 'nano_x', '6000', now() - interval '10 days', now()),
      ('n-both', 'both', 'xno', 'nano_x', '7000', now() - interval '10 days', now())`;
    const snapshots = (await listOpenInvoices()).filter((invoice) => invoice.userId === 'retry' || invoice.userId === 'both');
    await purgeUnpaidAccounts(7, [], nano);
    expect(await status('n-retry')).toBe('cancelled');
    expect(await status('n-both')).toBe('cancelled');
    const retryNew = await openInvoice('retry', 'xno', nano);
    const bothNew = await openInvoice('both', 'xno', nano);
    expect(retryNew.status).toBe('pending');

    chain = async (amount) =>
      amount === 6000n || amount === 7000n || amount === BigInt(bothNew.amount)
        ? { confirmed: 0n, unconfirmed: amount, txids: ['D'.repeat(64)] }
        : { confirmed: 0n, unconfirmed: 0n, txids: [] };
    const retrySnapshot = snapshots.find((invoice) => invoice.id === 'n-retry')!;
    expect((await refreshInvoice(retrySnapshot, nano)).status).toBe('confirming');
    expect(await status('n-retry')).toBe('confirming');
    expect(await status(retryNew.id)).toBe('cancelled');
    expect((await sql`select unconfirmed from registration_payments where id = 'n-retry'`)[0]!.unconfirmed).toBe('6000');

    // The new invoice already has money on it: it keeps the slot, and the
    // closed one stores the reading without reopening
    expect((await refreshInvoice(bothNew, nano)).status).toBe('confirming');
    const bothSnapshot = snapshots.find((invoice) => invoice.id === 'n-both')!;
    expect((await refreshInvoice(bothSnapshot, nano)).status).toBe('cancelled');
    expect(await status(bothNew.id)).toBe('confirming');
    expect((await sql`select unconfirmed from registration_payments where id = 'n-both'`)[0]!.unconfirmed).toBe('7000');

    // Confirmed: the reopened invoice is paid and the account unlocked
    chain = async (amount) =>
      amount === 6000n ? { confirmed: 6000n, unconfirmed: 0n, txids: ['D'.repeat(64)] } : { confirmed: 0n, unconfirmed: 0n, txids: [] };
    const reopened = (await listOpenInvoices()).find((invoice) => invoice.id === 'n-retry')!;
    expect((await refreshInvoice(reopened, nano)).status).toBe('paid');
    expect((await sql`select payment_pending from users where id = 'retry'`)[0]!.payment_pending).toBe(false);
  } finally {
    await close?.();
    await sql.unsafe('drop schema if exists ' + namespace + ' cascade');
    await sql.end();
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
    vi.doUnmock('../server/utils/payments/xno');
    vi.doUnmock('../server/tracker/client');
  }
});
