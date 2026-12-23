/**
 * Nano (XNO): payments go to the admin's account. Nano has no memo and no
 * way to derive receiving addresses from a public key, so each invoice asks
 * for a unique amount instead: the price plus a small tag (a multiple of
 * 0.000001 XNO) that no other recent invoice uses. Only transfers of exactly
 * that amount count for the invoice. A confirmed Nano block is final, so
 * there is nothing to wait for once the node reports it confirmed.
 *
 * Read-only: the server only reads the account through a node's RPC
 * (account_info, account_history, receivable, blocks_info). No key, no seed.
 */

import { blake2b } from '@noble/hashes/blake2.js';
import type { ChainReceipt } from './http';

const TIMEOUT_MS = 10_000;

/** Tags are multiples of 0.000001 XNO, so the amount stays easy to type */
export const XNO_TAG_UNIT = 10n ** 24n;
/** Tags 1..9999: at most 0.009999 XNO on top of the price */
export const XNO_TAG_SLOTS = 9999;
/** Once those are all in use, tags go on up to here (0.099999 XNO) rather than refuse sign-ups */
export const XNO_TAG_MAX = 99_999;

/** Setting that keeps the amounts handed out lately ("raw:ms,raw:ms"), sealed by panic mode */
export const XNO_RESERVED_KEY = 'payments_xno_reserved';

const ALPHABET = '13456789abcdefghijkmnopqrstuwxyz';
const ADDRESS = /^(?:nano|xrb)_[13][13-9a-km-uw-z]{59}$/;

function decodeBase32(text: string): Uint8Array {
  // 5 bits per character, read from the left
  let bits = 0n;
  for (const char of text) bits = (bits << 5n) | BigInt(ALPHABET.indexOf(char));
  const length = Math.floor((text.length * 5) / 8);
  const out = new Uint8Array(length);
  for (let i = length - 1; i >= 0; i--) {
    out[i] = Number(bits & 0xffn);
    bits >>= 8n;
  }
  return out;
}

/**
 * The 32-byte public key of a Nano address, or null when the address is
 * malformed or its checksum (blake2b-40 of the key, reversed) does not match
 */
export function nanoPublicKey(address: string): Uint8Array | null {
  if (!ADDRESS.test(address)) return null;
  const body = address.slice(address.indexOf('_') + 1);
  // 52 characters = 4 zero padding bits + the 256-bit key
  const key = decodeBase32(body.slice(0, 52));
  const checksum = decodeBase32(body.slice(52));
  const expected = blake2b(key, { dkLen: 5 }).reverse();
  return checksum.every((byte, i) => byte === expected[i]) ? key : null;
}

export function isNanoAddress(value: string): boolean {
  return nanoPublicKey(value) !== null;
}

/**
 * Amount for a new invoice: the price plus the first free tag, starting at
 * `start` and wrapping around, then the larger tags when the small ones are
 * all in use. `taken` holds the amounts (raw, decimal text) other invoices may
 * still be paid with. Null when every tag is in use.
 */
export function pickXnoAmount(
  price: bigint,
  start: number,
  taken: Set<string>
): { amount: bigint; tag: number } | null {
  for (let i = 0; i < XNO_TAG_MAX; i++) {
    const tag = i < XNO_TAG_SLOTS ? ((Math.max(start, 1) - 1 + i) % XNO_TAG_SLOTS) + 1 : i + 1;
    const amount = price + BigInt(tag) * XNO_TAG_UNIT;
    if (!taken.has(amount.toString())) return { amount, tag };
  }
  return null;
}

/** Nano node RPC call ({ action, ... }); throws on transport and node errors */
export async function nanoRpc<T>(url: string, body: Record<string, unknown>): Promise<T> {
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  if (!res.ok) throw new Error(`${body.action}: HTTP ${res.status}`);
  const data = (await res.json()) as (T & { error?: string }) | null;
  if (typeof data !== 'object' || data === null) throw new Error(`${body.action}: malformed RPC response`);
  if (typeof data.error === 'string') throw new Error(`${body.action}: ${data.error}`);
  return data;
}

/** Confirmed height of the receiving account: 0 while it is not opened */
export async function xnoConfirmedHeight(rpcUrl: string, address: string): Promise<number> {
  try {
    const info = await nanoRpc<{ confirmation_height?: string }>(rpcUrl, {
      action: 'account_info',
      account: address,
    });
    return Number(info.confirmation_height ?? 0);
  } catch (err) {
    if (/account not found/i.test((err as Error).message)) return 0;
    throw err;
  }
}

export interface NanoHistoryEntry {
  type: string;
  amount: string;
  height: string;
  hash: string;
  confirmed?: string | boolean;
}

/**
 * Receives of exactly `amount` above `startHeight` (the account's height when
 * the invoice was created): older blocks cannot pay a newer invoice
 */
export function sumNanoReceives(
  entries: NanoHistoryEntry[],
  amount: bigint,
  startHeight: number
): ChainReceipt {
  let confirmed = 0n;
  let unconfirmed = 0n;
  const txids: string[] = [];
  for (const entry of entries) {
    if (entry.type !== 'receive' || Number(entry.height) <= startHeight) continue;
    if (entry.amount !== amount.toString()) continue;
    txids.push(entry.hash);
    if (String(entry.confirmed) === 'true') confirmed += amount;
    else unconfirmed += amount;
  }
  return { confirmed, unconfirmed, txids };
}

export interface NanoBlockInfo {
  amount: string;
  local_timestamp: string;
  confirmed: string | boolean;
  /** "0" once the send has been received (blocks_info with receivable/pending) */
  receivable?: string;
  pending?: string;
}

/**
 * Sends of exactly `amount` that the account has not received yet. Only
 * blocks the node saw after `notBefore` (unix seconds) count: an old
 * unreceived transfer cannot pay a new invoice.
 */
export function sumNanoReceivable(
  blocks: Record<string, NanoBlockInfo>,
  amount: bigint,
  notBefore: number
): ChainReceipt {
  let confirmed = 0n;
  let unconfirmed = 0n;
  const txids: string[] = [];
  for (const [hash, block] of Object.entries(blocks)) {
    if (block.amount !== amount.toString()) continue;
    if (Number(block.local_timestamp) < notBefore) continue;
    // Received since the receivable list was read: the receive is counted
    // from the history instead (or on the next check), never twice
    if (block.receivable === '0' || block.pending === '0') continue;
    txids.push(hash);
    if (String(block.confirmed) === 'true') confirmed += amount;
    else unconfirmed += amount;
  }
  return { confirmed, unconfirmed, txids };
}

const HISTORY_PAGE = 100;
const HISTORY_PAGES = 20;
const RECEIVABLE_COUNT = 1000;
/**
 * Every Nano invoice reads the same account: the newest history page and the
 * receivable list are shared for a few seconds, so a watcher cycle costs about
 * two RPC calls per receiving address, not per invoice (public nodes limit
 * requests per day)
 */
const SHARED_READ_MS = 20_000;
const sharedReads = new Map<string, { at: number; value: Promise<unknown> }>();

function sharedRead<T>(key: string, load: () => Promise<T>): Promise<T> {
  const now = Date.now();
  for (const [k, entry] of sharedReads) if (now - entry.at >= SHARED_READ_MS) sharedReads.delete(k);
  const hit = sharedReads.get(key);
  if (hit) return hit.value as Promise<T>;
  const value = load();
  sharedReads.set(key, { at: now, value });
  value.catch(() => sharedReads.delete(key));
  return value;
}

type HistoryPage = { history?: NanoHistoryEntry[] | ''; previous?: string };

async function historyPage(rpcUrl: string, address: string, head?: string): Promise<HistoryPage> {
  const load = () =>
    nanoRpc<HistoryPage>(rpcUrl, {
      action: 'account_history',
      account: address,
      count: String(HISTORY_PAGE),
      ...(head && { head }),
    }).catch((err: Error): HistoryPage => {
      if (/account not found/i.test(err.message)) return { history: [] };
      throw err;
    });
  return load();
}

type ReceivableList = { blocks?: Record<string, string> | '' };

/**
 * Smallest pending transfer worth listing for an invoice: its amount rounded
 * down to a power of ten, so invoices of about the same price share one
 * reading. The list is capped: with a lower threshold, a thousand worthless
 * transfers would fill it and hide the real payments.
 */
export function receivableThreshold(amount: bigint): bigint {
  return 10n ** BigInt(amount.toString().length - 1);
}

/**
 * The receivable list, then the newest history page, read together and shared
 * by every invoice: the list is never newer than the page, so a send received
 * in between is in the list (and blocks_info then reports it received) or in
 * the page, never in neither
 */
function newestReadings(key: string, rpcUrl: string, address: string, threshold: bigint, fresh: boolean) {
  // A fresh check reads the account now (and refreshes the shared entry)
  if (fresh) sharedReads.delete(key);
  return sharedRead(key, async () => {
    const receivable = await nanoRpc<ReceivableList>(rpcUrl, {
      action: 'receivable',
      account: address,
      count: String(RECEIVABLE_COUNT),
      threshold: threshold.toString(),
    });
    const history = await historyPage(rpcUrl, address);
    return { receivable, history };
  });
}

/** What arrived for one invoice: pocketed receives plus pending sends */
export async function checkXnoInvoice(
  rpcUrl: string,
  address: string,
  amount: bigint,
  startHeight: number,
  notBefore: number,
  /** Skip the shared readings: an overdue invoice must not be judged on a reading up to 20 s old */
  fresh = false
): Promise<ChainReceipt> {
  const threshold = receivableThreshold(amount);
  const readingsKey = `newest|${rpcUrl}|${address}|${threshold}`;
  const newest = await newestReadings(readingsKey, rpcUrl, address, threshold, fresh);

  // History, newest first, down to the height the invoice started at. Only the
  // newest page is shared: older pages are read by old invoices only
  const entries: NanoHistoryEntry[] = [];
  let head: string | undefined;
  // False when the page budget ran out before the invoice's start height
  let historyComplete = false;
  for (let page = 0; page < HISTORY_PAGES; page++) {
    const result = head ? await historyPage(rpcUrl, address, head) : newest.history;
    const history = Array.isArray(result.history) ? result.history : [];
    entries.push(...history);
    const last = history.at(-1);
    if (!result.previous || !last || Number(last.height) <= startHeight + 1) {
      historyComplete = true;
      break;
    }
    head = result.previous;
  }
  const received = sumNanoReceives(entries, amount, startHeight);

  // Sent to the account but not received yet (the wallet is offline)
  const receivableBlocks = Object.entries(newest.receivable.blocks || {});
  const hashes = receivableBlocks.filter(([, raw]) => raw === amount.toString()).map(([hash]) => hash);
  let pending: ChainReceipt = { confirmed: 0n, unconfirmed: 0n, txids: [] };
  // Matching sends received after the shared readings were taken
  let receivedDuringCheck = 0;
  if (hashes.length > 0) {
    const info = await nanoRpc<{ blocks: Record<string, NanoBlockInfo> }>(rpcUrl, {
      action: 'blocks_info',
      hashes,
      // Whether each send is still unreceived ("pending" before node V24)
      receivable: 'true',
      pending: 'true',
    });
    pending = sumNanoReceivable(info.blocks ?? {}, amount, notBefore);
    receivedDuringCheck = Object.values(info.blocks ?? {}).filter(
      (block) =>
        block.amount === amount.toString() &&
        Number(block.local_timestamp) >= notBefore &&
        (block.receivable === '0' || block.pending === '0')
    ).length;
  }

  const total: ChainReceipt = {
    confirmed: received.confirmed + pending.confirmed,
    unconfirmed: received.unconfirmed + pending.unconfirmed,
    txids: [...received.txids, ...pending.txids],
  };
  // A matching send was received after the shared readings were taken: they
  // are stale, so whatever this check reports, the next one reads them again
  if (receivedDuringCheck > 0) sharedReads.delete(readingsKey);
  // A partial read is not proof that nothing arrived: report a failed check
  // (the watcher then keeps the account) unless the invoice is already paid
  const receivableComplete = receivableBlocks.length < RECEIVABLE_COUNT;
  if (total.confirmed < amount && (!historyComplete || !receivableComplete)) {
    throw new Error(
      historyComplete
        ? `receivable: ${RECEIVABLE_COUNT}+ pending transfers, list incomplete`
        : `account_history: more than ${HISTORY_PAGES * HISTORY_PAGE} blocks since the invoice, history incomplete`
    );
  }
  // A matching send was received after the (possibly cached) history page was
  // read: it is in neither reading, so retry rather than report nothing
  if (total.confirmed < amount && receivedDuringCheck > 0) {
    throw new Error('a matching transfer was received during the check, check again');
  }
  return total;
}
