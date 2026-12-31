import { randomUUID } from 'node:crypto';
import postgres from 'postgres';
import { expect, it, vi } from 'vitest';

const url = process.env.PAGES_TEST_DATABASE_URL;

it.skipIf(!url)('closes an expired unpaid Nano invoice, keeps its amount a week, then purges the account', async () => {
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
      insert into users (id, payment_pending, created_at) values
        ('old', true, now() - interval '10 days'),
        ('young', true, now() - interval '1 day'),
        ('paying', true, now() - interval '10 days'),
        ('active', false, now() - interval '1 day');
      insert into invitations values ('i', 'old', now() - interval '10 days');
      insert into registration_payments (id, user_id, currency, address, amount, created_at, checked_at) values
        ('n-old', 'old', 'xno', 'nano_x', '1000', now() - interval '10 days', now()),
        ('n-young', 'young', 'xno', 'nano_x', '2000', now() - interval '1 day', now()),
        ('n-paying', 'paying', 'xno', 'nano_x', '3000', now() - interval '10 days', now());
      insert into registration_payments (id, user_id, currency, address, amount, unconfirmed, status, created_at) values
        ('b-paying', 'paying', 'btc', 'bc1x', '5000', '5000', 'confirming', now() - interval '10 days')`);
    scoped.searchParams.set('options', '-c search_path=' + namespace);
    vi.stubEnv('DATABASE_URL', scoped.toString());
    vi.stubGlobal('createError', (error: unknown) => error);
    close = (await import('../server/db')).closeDatabase;
    const { purgeUnpaidAccounts, listOpenInvoices, openInvoice } = await import('../server/utils/payments/invoices');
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

    // A routine check stamped checked_at just now: the expired account is not
    // deleted, but its unpaid Nano invoice is closed so that the week starts
    expect(await purgeUnpaidAccounts(7)).toBe(0);
    expect(await status('n-old')).toBe('cancelled');
    expect(await userIds()).toEqual(['active', 'old', 'paying', 'young']);
    // Not expired yet, or money on the way: the Nano invoice stays open
    expect(await status('n-young')).toBe('pending');
    expect(await status('n-paying')).toBe('pending');
    expect((await listOpenInvoices()).map((invoice) => invoice.id).sort()).toEqual(['b-paying', 'n-paying', 'n-young']);

    // Within the week the closed invoice still reserves its amount
    expect(await purgeUnpaidAccounts(7)).toBe(0);
    expect(await userIds()).toEqual(['active', 'old', 'paying', 'young']);

    // Once the week after the closure is over, the account goes and its invite is free again
    await sql`update registration_payments set checked_at = now() - interval '8 days' where id = 'n-old'`;
    expect(await purgeUnpaidAccounts(7)).toBe(1);
    expect(await userIds()).toEqual(['active', 'paying', 'young']);
    expect((await sql`select used_by from invitations where id = 'i'`)[0]!.used_by).toBeNull();

    // A failed check this cycle protects the account, its Nano invoice included
    await sql`update users set created_at = now() - interval '10 days' where id = 'young'`;
    await sql`update registration_payments set created_at = now() - interval '10 days' where id = 'n-young'`;
    expect(await purgeUnpaidAccounts(7, ['young'])).toBe(0);
    expect(await status('n-young')).toBe('pending');
  } finally {
    await close?.();
    await sql.unsafe('drop schema if exists ' + namespace + ' cascade');
    await sql.end();
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  }
});
