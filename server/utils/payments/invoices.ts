/**
 * Registration invoices: one per (account, coin), with its own receiving
 * address or reference. The amount is locked when the invoice is created, so
 * a later price change does not affect it. Once enough is confirmed on-chain
 * the account is unlocked (users.payment_pending = false).
 */

import { randomInt } from 'node:crypto';
import { and, eq, gt, inArray, lt, notInArray, or, sql } from 'drizzle-orm';
import { db } from '../../db';
import { invitations, panicState, registrationPayments, settings, users } from '../../db/schema';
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
import { checkXnoInvoice, pickXnoAmount, XNO_RESERVED_KEY, XNO_TAG_SLOTS, xnoConfirmedHeight } from './xno';
import { invalidateTrackerUsers } from '../../tracker/client';
import { PANIC_LOCK_ID } from '../panic';

export type RegistrationPayment = typeof registrationPayments.$inferSelect;

// Serializes BTC index allocation across requests and nodes
const BTC_INDEX_LOCK_ID = 7_202_611;
// Serializes XNO amount allocation across requests and nodes. An id of its own:
// 7_202_612 is panic mode
const XNO_AMOUNT_LOCK_ID = 7_202_630;

const OPEN_STATUSES = ['pending', 'confirming'] as const;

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

// A Nano amount is not handed out again while an invoice with it may still be
// paid: open invoices, and any invoice from the last 30 days
const XNO_AMOUNT_REUSE_MS = 30 * 86_400_000;
// A paid amount stays taken for a year: the wallet may receive that transfer
// months later, and it would then pay a newer invoice of the same amount
const XNO_PAID_REUSE_MS = 365 * 86_400_000;

/** Panic mode encrypts the amounts of Nano invoices: they are no numbers then */
function isSealed(invoice: Pick<RegistrationPayment, 'amount'>): boolean {
  return !/^\d+$/.test(invoice.amount);
}

function parseXnoReserved(value: string | undefined, since: number): Map<string, number> {
  const reserved = new Map<string, number>();
  for (const item of (value ?? '').split(',')) {
    const [raw, at] = item.split(':');
    if (raw && /^\d+$/.test(raw) && Number(at) >= since) reserved.set(raw, Number(at));
  }
  return reserved;
}

/**
 * Nano invoice: the price plus a free tag, from a random start (tags given in
 * order would tell which invoice came first, even with the amounts encrypted).
 * The amounts handed out in the last 30 days are kept in a setting, apart from
 * the invoices: purging an unpaid account deletes its invoice, but its amount
 * must stay reserved in case the payment still arrives. Call under
 * XNO_AMOUNT_LOCK_ID, inside the transaction that stores the invoice.
 */
async function takeXnoAmount(tx: Tx, price: bigint): Promise<bigint> {
  const now = Date.now();
  const [reservedRow] = await tx
    .select({ value: settings.value })
    .from(settings)
    .where(eq(settings.key, XNO_RESERVED_KEY));
  // Encrypted by panic mode: which amounts are taken is unknown until the restore
  if (reservedRow && !/^[\d:,]*$/.test(reservedRow.value)) {
    throw new Error('Nano amounts are encrypted (panic mode)');
  }
  const reserved = parseXnoReserved(reservedRow?.value, now - XNO_AMOUNT_REUSE_MS);
  const recent = await tx
    .select({ amount: registrationPayments.amount })
    .from(registrationPayments)
    .where(
      and(
        eq(registrationPayments.currency, 'xno'),
        or(
          inArray(registrationPayments.status, [...OPEN_STATUSES]),
          gt(registrationPayments.createdAt, new Date(now - XNO_AMOUNT_REUSE_MS)),
          and(
            eq(registrationPayments.status, 'paid'),
            gt(registrationPayments.createdAt, new Date(now - XNO_PAID_REUSE_MS))
          )
        )
      )
    );

  const taken = new Set([...recent.map((r) => r.amount), ...reserved.keys()]);
  const picked = pickXnoAmount(price, randomInt(1, XNO_TAG_SLOTS + 1), taken);
  if (!picked) throw new Error('Every Nano amount tag is in use, try again later');
  reserved.set(picked.amount.toString(), now);
  const value = [...reserved].map(([raw, at]) => `${raw}:${at}`).join(',');
  await tx
    .insert(settings)
    .values({ key: XNO_RESERVED_KEY, value })
    .onConflictDoUpdate({ target: settings.key, set: { value, updatedAt: new Date() } });
  return picked.amount;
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
    // Read before the lock: receives above this height are new for the invoice
    const xnoHeight = await xnoConfirmedHeight(config.xno.rpcUrl, config.xno.address);
    return db.transaction(async (tx) => {
      // Panic mode encrypts the reserved amounts and every invoice amount under
      // its own lock: take it shared first (panic never takes the amount lock,
      // so the order has no cycle). Panic then waits for this invoice, or has
      // already run and the invoice is refused.
      await tx.execute(sql`select pg_advisory_xact_lock_shared(${PANIC_LOCK_ID})`);
      const [panic] = await tx.select({ encrypted: panicState.isEncrypted }).from(panicState).limit(1);
      if (panic?.encrypted) {
        throw createError({ statusCode: 503, message: 'Payments are unavailable while the site is locked' });
      }
      await tx.execute(sql`select pg_advisory_xact_lock(${XNO_AMOUNT_LOCK_ID})`);
      const raced = await findOpenInvoice(tx, userId, currency);
      if (raced) return raced;

      const unique = await takeXnoAmount(tx, BigInt(amount));
      const [created] = await tx
        .insert(registrationPayments)
        .values({
          id,
          userId,
          currency,
          address: config.xno.address,
          xnoHeight,
          amount: unique.toString(),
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

/** Accounts created before this date may be purged (see purgeUnpaidAccounts) */
export function purgeCutoffFor(pendingDays: number, now = Date.now()): Date {
  return new Date(now - pendingDays * 86_400_000);
}

async function readChain(
  invoice: RegistrationPayment,
  config: PaidRegistrationConfig,
  purgeCutoff?: Date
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
    case 'xno': {
      if (isSealed(invoice)) throw new Error('Invoice amount is encrypted (panic mode)');
      // An account the watcher may purge in this cycle is checked on fresh
      // readings, so a transfer sent in the last seconds still saves it. The
      // watcher passes the cutoff its purge will use, so both decisions agree.
      const [owner] = await db
        .select({ createdAt: users.createdAt })
        .from(users)
        .where(eq(users.id, invoice.userId));
      const purgeable =
        !!owner && owner.createdAt.getTime() <= (purgeCutoff ?? purgeCutoffFor(config.pendingDays)).getTime();
      return checkXnoInvoice(
        config.xno.rpcUrl,
        invoice.address,
        BigInt(invoice.amount),
        invoice.xnoHeight ?? 0,
        notBefore,
        purgeable
      );
    }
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
  const now = new Date();
  await db.transaction(async (tx) => {
    if (invoiceId) {
      await tx
        .update(registrationPayments)
        .set({ status: 'paid', paidAt: now, approvedBy })
        .where(eq(registrationPayments.id, invoiceId));
    }
    await tx
      .update(registrationPayments)
      .set({ status: 'cancelled' })
      .where(
        and(
          eq(registrationPayments.userId, userId),
          inArray(registrationPayments.status, [...OPEN_STATUSES])
        )
      );
    await tx.update(users).set({ paymentPending: false }).where(eq(users.id, userId));
  });
  // The tracker refuses unpaid accounts: let this one announce at once
  invalidateTrackerUsers();
}

/** Read the chain for one open invoice, store the amounts, unlock if paid */
export async function refreshInvoice(
  invoice: RegistrationPayment,
  config: PaidRegistrationConfig,
  /** The watcher's purge cutoff for this cycle */
  purgeCutoff?: Date
): Promise<RegistrationPayment> {
  if (!(OPEN_STATUSES as readonly string[]).includes(invoice.status)) return invoice;

  const receipt = await readChain(invoice, config, purgeCutoff);
  const status = invoiceStatus(BigInt(invoice.amount), receipt.confirmed, receipt.unconfirmed);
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
 */
export async function purgeUnpaidAccounts(
  pendingDays: number,
  skipUserIds: string[] = [],
  cutoff: Date = purgeCutoffFor(pendingDays)
): Promise<number> {
  const stale = await db
    .select({ id: users.id })
    .from(users)
    .where(
      and(
        eq(users.paymentPending, true),
        lt(users.createdAt, cutoff),
        skipUserIds.length > 0 ? notInArray(users.id, skipUserIds) : undefined,
        sql`not exists (
          select 1 from ${registrationPayments}
          where ${registrationPayments.userId} = ${users.id}
            and (${registrationPayments.received} <> '0'
              or ${registrationPayments.unconfirmed} <> '0'
              or ${registrationPayments.status} in ('confirming', 'paid'))
        )`
      )
    )
    .limit(500);

  let purged = 0;
  for (const { id } of stale) {
    try {
      const deleted = await db.transaction(async (tx) => {
        // The list above was read without a lock: a payment credited since then
        // keeps the account. Its invoices first, then the user, in the order
        // activateAccount takes them.
        const invoices = await tx
          .select({
            received: registrationPayments.received,
            unconfirmed: registrationPayments.unconfirmed,
            status: registrationPayments.status,
          })
          .from(registrationPayments)
          .where(eq(registrationPayments.userId, id))
          .orderBy(registrationPayments.id)
          .for('update');
        const credited = invoices.some(
          (i) => i.received !== '0' || i.unconfirmed !== '0' || i.status === 'confirming' || i.status === 'paid'
        );
        if (credited) return false;
        // Row lock: an unlock running now waits, so the check below holds
        // until the delete (paid in the meantime means kept, invite included)
        const [locked] = await tx
          .select({ id: users.id })
          .from(users)
          .where(and(eq(users.id, id), eq(users.paymentPending, true)))
          .for('update');
        if (!locked) return false;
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
  const base = {
    id: invoice.id,
    currency,
    address: invoice.address,
    reference: invoice.solReference,
    status: invoice.status,
    txids: invoice.txids,
    createdAt: invoice.createdAt,
    checkedAt: invoice.checkedAt,
    paidAt: invoice.paidAt,
  };
  // The admin list must still open while panic mode is active
  if (isSealed(invoice)) {
    return { ...base, amount: '?', received: '?', unconfirmed: '?', due: '?', uri: '' };
  }
  const amount = BigInt(invoice.amount);
  const seen = BigInt(invoice.received) + BigInt(invoice.unconfirmed);
  const due = amount > seen ? amount - seen : 0n;
  return {
    ...base,
    amount: fromAtomic(amount, currency),
    received: fromAtomic(invoice.received, currency),
    unconfirmed: fromAtomic(invoice.unconfirmed, currency),
    due: fromAtomic(due, currency),
    uri: paymentUri(currency, invoice.address, fromAtomic(due > 0n ? due : amount, currency), invoice.solReference),
  };
}

export type InvoiceView = ReturnType<typeof invoiceView>;
