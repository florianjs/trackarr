/**
 * Registration invoices: one per (account, coin), with its own receiving
 * address or reference. The amount is locked when the invoice is created, so
 * a later price change does not affect it. Once enough is confirmed on-chain
 * the account is unlocked (users.payment_pending = false).
 */

import { randomInt } from 'node:crypto';
import { and, eq, gt, inArray, lt, ne, notInArray, or, sql } from 'drizzle-orm';
import { db } from '../../db';
import { invitations, registrationPayments, settings, users } from '../../db/schema';
import {
  availableCurrencies,
  fromAtomic,
  invoiceStatus,
  toAtomic,
  type PaidRegistrationConfig,
  paymentUri,
  type PaymentCurrency,
} from '../../../shared/utils/paidRegistration';
import type { ChainReceipt } from './http';
import { checkBtcAddress, deriveBtcAddress, nextReceiveIndex } from './btc';
import { checkXmrSubaddress, createXmrSubaddress, moneroRpcUrl } from './xmr';
import { checkSolReference, newSolReference } from './sol';
import { checkNanoPayment, freeNanoTag, nanoInvoiceAmount } from './xno';
import { invalidateTrackerUsers } from '../../tracker/client';

export type RegistrationPayment = typeof registrationPayments.$inferSelect;

// Serializes BTC index allocation across requests and nodes
const BTC_INDEX_LOCK_ID = 7_202_611;
// Serializes the choice of Nano amounts: two invoices must never share one
const XNO_AMOUNT_LOCK_ID = 7_202_612;
// A Nano amount is not handed out again for this long after its invoice was made
const XNO_AMOUNT_REUSE_MS = 7 * 86_400_000;

const OPEN_STATUSES = ['pending', 'confirming'] as const;

/**
 * Nano invoices whose amount is still reserved: every open one, and every one
 * made or closed within the last week. Closing an invoice stamps `checkedAt`
 * and a closed invoice is never checked again, so for a closed invoice it is
 * the closure time: a send made just before the closure can never fall inside
 * a later invoice's payment window. Routine checks of an open invoice also
 * stamp `checkedAt`, which is why it only counts once the invoice is closed.
 */
function xnoAmountReserved() {
  const cutoff = new Date(Date.now() - XNO_AMOUNT_REUSE_MS);
  return and(
    eq(registrationPayments.currency, 'xno'),
    or(
      inArray(registrationPayments.status, [...OPEN_STATUSES]),
      gt(registrationPayments.createdAt, cutoff),
      gt(registrationPayments.checkedAt, cutoff),
      gt(registrationPayments.paidAt, cutoff)
    )
  )!;
}

/**
 * Lock the account's row. Every transaction that changes an account's invoices
 * takes this lock first, so two of them never wait on each other's invoices.
 */
async function lockUser(tx: Tx, userId: string): Promise<void> {
  await tx.select({ id: users.id }).from(users).where(eq(users.id, userId)).for('update');
}

/** Coins a new account can pay with right now */
export function offeredCurrencies(config: PaidRegistrationConfig): PaymentCurrency[] {
  return availableCurrencies(config).filter((c) => c !== 'xmr' || moneroRpcUrl() !== null);
}

export async function listUserInvoices(userId: string): Promise<RegistrationPayment[]> {
  return db
    .select()
    .from(registrationPayments)
    .where(eq(registrationPayments.userId, userId))
    .orderBy(registrationPayments.createdAt);
}

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];

/** The account's open invoice for this coin, if any (at most one: unique index) */
async function findOpenInvoice(
  executor: typeof db | Tx,
  userId: string,
  currency: PaymentCurrency
): Promise<RegistrationPayment | undefined> {
  const [existing] = await executor
    .select()
    .from(registrationPayments)
    .where(
      and(
        eq(registrationPayments.userId, userId),
        eq(registrationPayments.currency, currency),
        inArray(registrationPayments.status, [...OPEN_STATUSES])
      )
    )
    .limit(1);
  return existing;
}

// Next Bitcoin receive index, kept in the settings table: invoices go away
// with a purged account, the mark of the addresses handed out must not
const BTC_NEXT_INDEX_KEY = 'payments_btc_next_index';

/**
 * Take the next Bitcoin receive index. Call under BTC_INDEX_LOCK_ID, inside
 * the transaction that stores the invoice: a failed insert gives it back.
 */
async function takeBtcIndex(tx: Tx): Promise<number> {
  const [stored] = await tx
    .select({ value: settings.value })
    .from(settings)
    .where(eq(settings.key, BTC_NEXT_INDEX_KEY));
  const [used] = await tx
    .select({ highest: sql<number | null>`max(${registrationPayments.btcIndex})` })
    .from(registrationPayments);

  const index = nextReceiveIndex(stored?.value, used?.highest == null ? null : Number(used.highest));
  const value = String(index + 1);
  await tx
    .insert(settings)
    .values({ key: BTC_NEXT_INDEX_KEY, value })
    .onConflictDoUpdate({ target: settings.key, set: { value, updatedAt: new Date() } });
  return index;
}

/** The user's invoice for this coin, created on first request */
export async function openInvoice(
  userId: string,
  currency: PaymentCurrency,
  config: PaidRegistrationConfig
): Promise<RegistrationPayment> {
  const existing = await findOpenInvoice(db, userId, currency);
  if (existing) return existing;

  if (!offeredCurrencies(config).includes(currency)) {
    throw createError({ statusCode: 400, message: 'This currency is not accepted' });
  }

  const id = crypto.randomUUID();
  const amount = toAtomic(config[currency].price, currency).toString();

  if (currency === 'btc') {
    return db.transaction(async (tx) => {
      await tx.execute(sql`select pg_advisory_xact_lock(${BTC_INDEX_LOCK_ID})`);
      // Every Bitcoin invoice is created under this lock: a parallel request
      // for the same account is done by now, and no second address is spent
      const raced = await findOpenInvoice(tx, userId, currency);
      if (raced) return raced;

      const btcIndex = await takeBtcIndex(tx);
      const address = deriveBtcAddress(config.btc.xpub, btcIndex);
      const [created] = await tx
        .insert(registrationPayments)
        .values({ id, userId, currency, address, btcIndex, amount })
        .returning();
      return created!;
    });
  }

  if (currency === 'xno') {
    return db.transaction(async (tx) => {
      // The account first, as everywhere else: an approval that unlocked it
      // after the endpoint read it must not leave a pending invoice behind
      await lockUser(tx, userId);
      const [account] = await tx
        .select({ paymentPending: users.paymentPending })
        .from(users)
        .where(eq(users.id, userId));
      if (!account?.paymentPending) {
        throw createError({ statusCode: 400, message: 'This account is already active' });
      }
      await tx.execute(sql`select pg_advisory_xact_lock(${XNO_AMOUNT_LOCK_ID})`);
      const raced = await findOpenInvoice(tx, userId, currency);
      if (raced) return raced;

      // The amount is what identifies the payment: never one an open invoice
      // has, nor one handed out recently
      const used = await tx
        .select({ amount: registrationPayments.amount })
        .from(registrationPayments)
        .where(
          or(
            and(eq(registrationPayments.currency, 'xno'), inArray(registrationPayments.status, [...OPEN_STATUSES])),
            xnoAmountReserved()
          )
        );
      const tag = freeNanoTag(BigInt(amount), new Set(used.map((row) => row.amount)), (max) => randomInt(max));
      if (tag === null) {
        throw createError({ statusCode: 503, message: 'Too many open Nano invoices, please try again later' });
      }
      const [created] = await tx
        .insert(registrationPayments)
        .values({
          id,
          userId,
          currency,
          address: config.xno.address,
          amount: nanoInvoiceAmount(BigInt(amount), tag).toString(),
        })
        .returning();
      return created!;
    });
  }

  const values =
    currency === 'xmr'
      ? await createXmrSubaddress(`trackarr:${userId}`).then((sub) => ({
          id,
          userId,
          currency,
          address: sub.address,
          xmrIndex: sub.index,
          amount,
        }))
      : {
          id,
          userId,
          currency,
          address: config.sol.address,
          solReference: newSolReference(),
          amount,
        };

  // One open invoice per (account, coin), kept by a unique index: when a
  // parallel request created it first, nothing is inserted and its invoice is
  // the one handed out
  const [created] = await db
    .insert(registrationPayments)
    .values(values)
    .onConflictDoNothing()
    .returning();
  if (created) return created;

  const winner = await findOpenInvoice(db, userId, currency);
  if (!winner) throw new Error(`Could not create the ${currency} invoice`);
  return winner;
}

/** True when another Nano invoice already counted this block */
async function isNanoBlockClaimed(hash: string, invoiceId: string): Promise<boolean> {
  const [row] = await db
    .select({ id: registrationPayments.id })
    .from(registrationPayments)
    .where(
      and(
        eq(registrationPayments.currency, 'xno'),
        ne(registrationPayments.id, invoiceId),
        sql`${hash} = any(${registrationPayments.txids})`
      )
    )
    .limit(1);
  return Boolean(row);
}

/** True when one of these Solana keys is the reference of an invoice */
async function isSolReference(keys: string[]): Promise<boolean> {
  if (keys.length === 0) return false;
  const [row] = await db
    .select({ id: registrationPayments.id })
    .from(registrationPayments)
    .where(inArray(registrationPayments.solReference, keys))
    .limit(1);
  return Boolean(row);
}

async function readChain(
  invoice: RegistrationPayment,
  config: PaidRegistrationConfig
): Promise<ChainReceipt> {
  // Only money sent for this invoice: block timestamps may lag up to 2 h
  const notBefore = Math.floor(invoice.createdAt.getTime() / 1000) - 7200;
  switch (invoice.currency as PaymentCurrency) {
    case 'btc':
      return checkBtcAddress(
        config.btc.esploraUrl,
        invoice.address,
        config.btc.confirmations,
        notBefore
      );
    case 'xmr':
      if (invoice.xmrIndex === null) throw new Error('Invoice has no subaddress index');
      return checkXmrSubaddress(invoice.xmrIndex, config.xmr.confirmations, notBefore);
    case 'sol':
      if (!invoice.solReference) throw new Error('Invoice has no reference');
      return checkSolReference(
        config.sol.rpcUrl,
        invoice.address,
        invoice.solReference,
        isSolReference
      );
    case 'xno':
      // The node's own receive time, not a miner's: a short margin is enough
      return checkNanoPayment(
        config.xno.rpcUrl,
        invoice.address,
        BigInt(invoice.amount),
        Math.floor(invoice.createdAt.getTime() / 1000) - 120,
        (hash) => isNanoBlockClaimed(hash, invoice.id)
      );
    default:
      throw new Error(`Unknown currency: ${invoice.currency}`);
  }
}

/**
 * Unlock the account and close its invoices. `invoiceId` is marked paid, the
 * user's other open invoices are cancelled. Idempotent.
 */
export async function activateAccount(
  userId: string,
  invoiceId: string | null,
  approvedBy: string | null = null
): Promise<void> {
  await db.transaction((tx) => closeInvoicesAndUnlock(tx, userId, invoiceId, approvedBy));
  // The tracker refuses unpaid accounts: let this one announce at once
  invalidateTrackerUsers();
}

/** The writes of activateAccount, inside the caller's transaction */
async function closeInvoicesAndUnlock(
  tx: Tx,
  userId: string,
  invoiceId: string | null,
  approvedBy: string | null
): Promise<void> {
  await lockUser(tx, userId);
  if (invoiceId) {
    await tx
      .update(registrationPayments)
      .set({ status: 'paid', paidAt: new Date(), approvedBy })
      .where(eq(registrationPayments.id, invoiceId));
  }
  await tx
    .update(registrationPayments)
    // checkedAt marks the closure: a Nano amount stays reserved a week past it
    .set({ status: 'cancelled', checkedAt: new Date() })
    .where(
      and(
        eq(registrationPayments.userId, userId),
        inArray(registrationPayments.status, [...OPEN_STATUSES])
      )
    );
  await tx.update(users).set({ paymentPending: false }).where(eq(users.id, userId));
}

/**
 * Store a Nano reading only while the invoice is still open, and unlock in the
 * same transaction. A Nano amount can be handed out again once its invoice is
 * closed and a week old, so a reading taken for an invoice that has closed
 * since may be another invoice's payment: it must not claim the block.
 *
 * One exception: an invoice the purge closed (the account is still locked)
 * less than a week ago. Its amount is still reserved for it, so a send of that
 * amount can only be its payment. Money seen on it reopens it; this covers a
 * check that read the payment just before the purge closed the invoice.
 *
 * The account may have opened a new Nano invoice since. Only one can be open,
 * so the reopened invoice, which has money on it, takes the place of a new one
 * that has none. If the new one has money too, the reading is stored and the
 * closed invoice stays closed (a payment, once confirmed, still unlocks).
 */
async function storeNanoReceipt(
  invoice: RegistrationPayment,
  receipt: ChainReceipt,
  status: ReturnType<typeof invoiceStatus>
): Promise<RegistrationPayment | null> {
  return db.transaction(async (tx) => {
    await lockUser(tx, invoice.userId);
    const seen = receipt.confirmed > 0n || receipt.unconfirmed > 0n;
    const [open] = await tx
      .select({ id: registrationPayments.id, status: registrationPayments.status })
      .from(registrationPayments)
      .innerJoin(users, eq(users.id, registrationPayments.userId))
      .where(
        and(
          eq(registrationPayments.id, invoice.id),
          or(
            inArray(registrationPayments.status, [...OPEN_STATUSES]),
            seen
              ? and(
                  eq(registrationPayments.status, 'cancelled'),
                  eq(users.paymentPending, true),
                  gt(registrationPayments.checkedAt, new Date(Date.now() - XNO_AMOUNT_REUSE_MS))
                )
              : undefined
          )
        )
      )
      .for('update', { of: registrationPayments });
    if (!open) return null;
    const reopen = status !== 'paid' && (open.status !== 'cancelled' || (await takeOpenSlot(tx, invoice)));
    const [updated] = await tx
      .update(registrationPayments)
      .set({
        received: receipt.confirmed.toString(),
        unconfirmed: receipt.unconfirmed.toString(),
        txids: receipt.txids,
        checkedAt: new Date(),
        ...(reopen && { status }),
      })
      .where(eq(registrationPayments.id, invoice.id))
      .returning();
    if (status === 'paid') {
      await closeInvoicesAndUnlock(tx, invoice.userId, invoice.id, null);
      return { ...updated!, status: 'paid' };
    }
    return updated!;
  });
}

/**
 * Free the account's one open Nano slot for a closed invoice being reopened:
 * a newer open Nano invoice with no money on it is closed. False when the
 * newer one has money on it, and so keeps the slot.
 */
async function takeOpenSlot(tx: Tx, invoice: RegistrationPayment): Promise<boolean> {
  const others = await tx
    .select({ id: registrationPayments.id, received: registrationPayments.received, unconfirmed: registrationPayments.unconfirmed })
    .from(registrationPayments)
    .where(
      and(
        eq(registrationPayments.userId, invoice.userId),
        eq(registrationPayments.currency, invoice.currency),
        inArray(registrationPayments.status, [...OPEN_STATUSES])
      )
    )
    .for('update');
  if (others.some((other) => BigInt(other.received) > 0n || BigInt(other.unconfirmed) > 0n)) return false;
  if (others.length > 0) {
    await tx
      .update(registrationPayments)
      // checkedAt marks the closure: its amount stays reserved a week past it
      .set({ status: 'cancelled', checkedAt: new Date() })
      .where(inArray(registrationPayments.id, others.map((other) => other.id)));
  }
  return true;
}

/** Read the chain for one open invoice, store the amounts, unlock if paid */
export async function refreshInvoice(
  invoice: RegistrationPayment,
  config: PaidRegistrationConfig
): Promise<RegistrationPayment> {
  if (!(OPEN_STATUSES as readonly string[]).includes(invoice.status)) return invoice;

  const receipt = await readChain(invoice, config);
  const status = invoiceStatus(BigInt(invoice.amount), receipt.confirmed, receipt.unconfirmed);

  if (invoice.currency === 'xno') {
    const stored = await storeNanoReceipt(invoice, receipt, status);
    if (!stored) {
      // Closed since it was listed: leave it as it is
      const [current] = await db
        .select()
        .from(registrationPayments)
        .where(eq(registrationPayments.id, invoice.id));
      return current ?? invoice;
    }
    if (stored.status === 'paid') {
      invalidateTrackerUsers();
      console.log(`[Payments] Account ${invoice.userId} unlocked (${invoice.currency} ${invoice.id})`);
    }
    return stored;
  }

  const [updated] = await db
    .update(registrationPayments)
    .set({
      received: receipt.confirmed.toString(),
      unconfirmed: receipt.unconfirmed.toString(),
      txids: receipt.txids,
      checkedAt: new Date(),
      // 'paid' is written by activateAccount, with the account, in one transaction.
      // An invoice closed since it was listed (account unlocked through another
      // coin) keeps its amounts up to date but is never reopened.
      ...(status !== 'paid' && {
        status: sql`case when ${registrationPayments.status} in ('pending', 'confirming') then ${status} else ${registrationPayments.status} end`,
      }),
    })
    .where(eq(registrationPayments.id, invoice.id))
    .returning();

  if (status === 'paid') {
    await activateAccount(invoice.userId, invoice.id);
    console.log(`[Payments] Account ${invoice.userId} unlocked (${invoice.currency} ${invoice.id})`);
    return { ...updated!, status: 'paid' };
  }
  return updated!;
}

/** Open invoices of accounts still locked */
export async function listOpenInvoices(): Promise<RegistrationPayment[]> {
  return db
    .select({ invoice: registrationPayments })
    .from(registrationPayments)
    .innerJoin(users, eq(users.id, registrationPayments.userId))
    .where(
      and(
        inArray(registrationPayments.status, [...OPEN_STATUSES]),
        eq(users.paymentPending, true)
      )
    )
    .then((rows) => rows.map((r) => r.invoice));
}

/**
 * Delete locked accounts older than `pendingDays` on which nothing was ever
 * seen. Accounts with money on the way are kept for an admin to settle. The
 * invite they used, if any, becomes usable again.
 *
 * `skipUserIds`: accounts whose chain check failed this cycle. Their stored
 * amounts may be stale (API outage): never delete on stale data.
 *
 * `config`: used to read the chain once more just before an unpaid Nano
 * invoice is closed. Without it, no Nano invoice is closed.
 */
export async function purgeUnpaidAccounts(
  pendingDays: number,
  skipUserIds: string[] = [],
  config?: PaidRegistrationConfig
): Promise<number> {
  const cutoff = new Date(Date.now() - pendingDays * 86_400_000);
  const accountExpired = and(
    eq(users.paymentPending, true),
    lt(users.createdAt, cutoff),
    sql`(${users.reservedUntil} is null or ${users.reservedUntil} < ${cutoff.getTime()})`,
    skipUserIds.length > 0 ? notInArray(users.id, skipUserIds) : undefined
  );

  // Accounts with money on the way, or paid, are kept for an admin to settle
  const nothingSeen = sql`not exists (
    select 1 from ${registrationPayments}
    where ${registrationPayments.userId} = ${users.id}
      and (${registrationPayments.received} <> '0'
        or ${registrationPayments.unconfirmed} <> '0'
        or ${registrationPayments.status} in ('confirming', 'paid'))
  )`;

  // An expired account's unpaid Nano invoice is closed first, without the
  // account: the closure starts the week its amount stays reserved, and the
  // account is deleted once that week is over. Each account is closed under
  // its own row lock, with the conditions read again, like the delete below.
  const unpaidNano = (userId?: string) =>
    and(
      eq(registrationPayments.currency, 'xno'),
      eq(registrationPayments.status, 'pending'),
      eq(registrationPayments.received, '0'),
      eq(registrationPayments.unconfirmed, '0'),
      lt(registrationPayments.createdAt, cutoff),
      userId ? eq(registrationPayments.userId, userId) : undefined,
      inArray(
        registrationPayments.userId,
        db.select({ id: users.id }).from(users).where(and(accountExpired, nothingSeen))
      )
    );
  const expiring = await db
    .selectDistinct({ userId: registrationPayments.userId })
    .from(registrationPayments)
    .where(unpaidNano())
    .limit(500);
  for (const { userId } of expiring) {
    if (!config) break;
    try {
      // A payment can arrive after this cycle's check. Read the chain again
      // first; anything seen, or a failed read, keeps the invoice open for the
      // next check to store. A check that read a payment and stores it after
      // the closure below still counts it (see storeNanoReceipt).
      const invoices = await db.select().from(registrationPayments).where(unpaidNano(userId));
      let keep = false;
      for (const invoice of invoices) {
        const receipt = await readChain(invoice, config);
        if (receipt.confirmed > 0n || receipt.unconfirmed > 0n) keep = true;
      }
      if (keep) continue;
      await db.transaction(async (tx) => {
        await lockUser(tx, userId);
        await tx
          .update(registrationPayments)
          .set({ status: 'cancelled', checkedAt: new Date() })
          .where(unpaidNano(userId));
      });
    } catch (err) {
      console.error(`[Payments] Could not close the Nano invoice of ${userId}:`, (err as Error).message);
    }
  }

  const stale = await db
    .select({ id: users.id })
    .from(users)
    .where(
      and(
        accountExpired,
        // A Nano amount stays reserved for a week (see xnoAmountReserved); the
        // invoice row is the reservation, so it must outlive that week
        sql`not exists (
          select 1 from ${registrationPayments}
          where ${registrationPayments.userId} = ${users.id}
            and ${xnoAmountReserved()}
        )`,
        nothingSeen
      )
    )
    .limit(500);

  let purged = 0;
  for (const { id } of stale) {
    try {
      const deleted = await db.transaction(async (tx) => {
        // Row lock: an unlock running now waits, so the check below holds
        // until the delete (paid in the meantime means kept, invite included).
        // The user row is locked before any invoice row, as everywhere else.
        const [locked] = await tx
          .select({ id: users.id })
          .from(users)
          .where(and(eq(users.id, id), eq(users.paymentPending, true)))
          .for('update');
        if (!locked) return false;
        // The list above was read before the lock: an invoice opened or paid
        // since then keeps the account (and its reserved Nano amount)
        const [kept] = await tx
          .select({ id: registrationPayments.id })
          .from(registrationPayments)
          .where(
            and(
              eq(registrationPayments.userId, id),
              or(
                xnoAmountReserved(),
                ne(registrationPayments.received, '0'),
                ne(registrationPayments.unconfirmed, '0'),
                inArray(registrationPayments.status, ['confirming', 'paid'])
              )
            )
          )
          .limit(1);
        if (kept) return false;
        await tx
          .update(invitations)
          .set({ usedBy: null, usedAt: null })
          .where(eq(invitations.usedBy, id));
        await tx.delete(users).where(eq(users.id, id));
        return true;
      });
      if (deleted) purged++;
    } catch (err) {
      console.error(`[Payments] Could not purge unpaid account ${id}:`, (err as Error).message);
    }
  }
  return purged;
}

/** What the payment page shows for one invoice (amounts as decimal strings) */
export function invoiceView(invoice: RegistrationPayment) {
  const currency = invoice.currency as PaymentCurrency;
  const amount = BigInt(invoice.amount);
  const seen = BigInt(invoice.received) + BigInt(invoice.unconfirmed);
  const due = amount > seen ? amount - seen : 0n;
  return {
    id: invoice.id,
    currency,
    address: invoice.address,
    reference: invoice.solReference,
    amount: fromAtomic(amount, currency),
    received: fromAtomic(invoice.received, currency),
    unconfirmed: fromAtomic(invoice.unconfirmed, currency),
    due: fromAtomic(due, currency),
    status: invoice.status,
    uri: paymentUri(currency, invoice.address, fromAtomic(due > 0n ? due : amount, currency), invoice.solReference),
    txids: invoice.txids,
    createdAt: invoice.createdAt,
    checkedAt: invoice.checkedAt,
    paidAt: invoice.paidAt,
  };
}

export type InvoiceView = ReturnType<typeof invoiceView>;
