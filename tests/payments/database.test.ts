import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { parsePaidRegistration, type PaidRegistrationConfig } from '../../shared/utils/paidRegistration';

vi.mock('../../server/tracker/client', () => ({ invalidateTrackerUsers: () => {} }));

const NANO = 'nano_3t6k35gi95xu6tergt6p69ck76ogmitsa8mnijtpxm9fkcm736xtoncuohr3';

// Started by tests/payments/run.sh on a disposable PostgreSQL, skipped otherwise
describe.skipIf(!process.env.PAYMENTS_TEST_DATABASE)('payments on PostgreSQL', async () => {
  const { db, closeDatabase } = await import('../../server/db');
  const { panicState, registrationPayments: payments, users } = await import('../../server/db/schema');
  const { PANIC_LOCK_ID } = await import('../../server/utils/panic');
  const { activateAccount, openInvoice, purgeUnpaidAccounts } = await import('../../server/utils/payments/invoices');

  let node: Server;
  let config: PaidRegistrationConfig;

  beforeAll(async () => {
    // A Nano node that has never seen the receiving account
    node = createServer((_req, res) => res.end(JSON.stringify({ error: 'Account not found' })));
    await new Promise<void>((resolve) => node.listen(0, '127.0.0.1', resolve));
    const rpcUrl = `http://127.0.0.1:${(node.address() as AddressInfo).port}`;
    config = parsePaidRegistration({ enabled: true, xno: { enabled: true, price: '1', address: NANO, rpcUrl } });
  });

  afterAll(async () => {
    node?.close();
    await closeDatabase();
  });

  async function lockedAccount(id: string) {
    await db.insert(users).values({
      id,
      username: id,
      authSalt: 'salt',
      authVerifier: 'verifier',
      passkey: `passkey-${id}`,
      paymentPending: true,
      createdAt: new Date(Date.now() - 40 * 86_400_000),
    });
  }

  async function withInvoice(id: string) {
    await lockedAccount(id);
    await db.insert(payments).values({ id: `invoice-${id}`, userId: id, currency: 'btc', address: 'address', amount: '5' });
  }

  const accounts = (id: string) => db.select().from(users).where(eq(users.id, id));
  const invoice = (id: string) => db.select().from(payments).where(eq(payments.id, `invoice-${id}`));

  /** Until some query waits for a lock */
  async function untilBlocked() {
    for (let i = 0; i < 200; i++) {
      const [row] = await db.execute<{ n: number }>(sql`select count(*)::int as n from pg_locks where not granted`);
      if (row!.n > 0) return;
      await new Promise((resolve) => setTimeout(resolve, 25));
    }
    throw new Error('The purge never waited for the payment');
  }

  it('keeps an account whose payment is credited while the purge runs', async () => {
    await withInvoice('racing');
    let purge: Promise<number> | undefined;
    // What refreshInvoice does: the amount first, the unlock in a second transaction
    await db.transaction(async (tx) => {
      await tx.update(payments).set({ received: '5' }).where(eq(payments.id, 'invoice-racing'));
      // Lists the account as unpaid, then meets the credited invoice
      purge = purgeUnpaidAccounts(7);
      await untilBlocked();
    });
    expect(await purge).toBe(0);
    await activateAccount('racing', 'invoice-racing');
    expect((await accounts('racing'))[0]?.paymentPending).toBe(false);
    expect((await invoice('racing'))[0]?.status).toBe('paid');
  });

  it('still deletes unpaid accounts, with or without an invoice', async () => {
    await withInvoice('unpaid');
    await lockedAccount('no-invoice');
    expect(await purgeUnpaidAccounts(7)).toBe(2);
    expect(await accounts('unpaid')).toHaveLength(0);
    expect(await invoice('unpaid')).toHaveLength(0);
  });

  it('unlocks and purges in parallel without a deadlock or a lost payment', async () => {
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      for (let i = 0; i < 20; i++) {
        const id = `parallel-${i}`;
        await withInvoice(id);
        const pay = async () => {
          const credited = await db
            .update(payments)
            .set({ received: '5' })
            .where(eq(payments.id, `invoice-${id}`))
            .returning();
          if (credited.length > 0) await activateAccount(id, `invoice-${id}`);
          return credited.length > 0;
        };
        const [paid] = await Promise.all([pay(), purgeUnpaidAccounts(7)]);
        // Purged before the payment was credited, or kept and unlocked
        expect((await accounts(id)).map((u) => u.paymentPending)).toEqual(paid ? [false] : []);
      }
      expect(errors.mock.calls).toEqual([]);
    } finally {
      errors.mockRestore();
    }
  });

  it('gives parallel Nano invoices different amounts, and one invoice per account', async () => {
    const ids = Array.from({ length: 30 }, (_, i) => `nano-${i}`);
    await Promise.all(ids.map(lockedAccount));
    const invoices = await Promise.all(ids.map((id) => openInvoice(id, 'xno', config)));
    expect(new Set(invoices.map((i) => i.amount)).size).toBe(30);
    const again = await Promise.all(Array.from({ length: 5 }, () => openInvoice('nano-0', 'xno', config)));
    expect(new Set(again.map((i) => i.id))).toEqual(new Set([invoices[0]!.id]));

    await lockedAccount('nano-new');
    const same = await Promise.all(Array.from({ length: 5 }, () => openInvoice('nano-new', 'xno', config)));
    expect(new Set(same.map((i) => i.id)).size).toBe(1);
  });

  it('makes a Nano invoice wait for panic mode, and refuses it once the site is locked', async () => {
    vi.stubGlobal('createError', (e: { statusCode: number; message: string }) => Object.assign(new Error(e.message), e));
    try {
      await lockedAccount('nano-panic');
      let opened: Promise<unknown> | undefined;
      // What panic mode does: its lock, then the encryption, in one transaction
      await db.transaction(async (tx) => {
        await tx.execute(sql`select pg_advisory_xact_lock(${PANIC_LOCK_ID})`);
        opened = openInvoice('nano-panic', 'xno', config).then(
          () => 'opened',
          (e: { statusCode?: number }) => e.statusCode
        );
        // The invoice must not be written beside the encryption
        await untilBlocked();
        await tx.insert(panicState).values({ isEncrypted: true });
      });
      expect(await opened).toBe(503);
      expect(await db.select().from(payments).where(eq(payments.userId, 'nano-panic'))).toHaveLength(0);
    } finally {
      await db.delete(panicState);
      vi.unstubAllGlobals();
    }
  });
});
