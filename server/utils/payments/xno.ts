/**
 * Nano: payments go to the admin's address; each invoice is told apart by its
 * exact amount (the price plus a tag of 1 to 999 millionths of XNO, unique
 * among open invoices). A payment is a send block of exactly that amount to the
 * address, made after the invoice, that the network has confirmed: final in
 * about a second, with no further confirmations to wait for. The node is only
 * read, it holds no key.
 */

import { blake2b } from '@noble/hashes/blake2.js';
import { trimSlash, type ChainReceipt } from './http';

const TIMEOUT_MS = 10_000;
const ALPHABET = '13456789abcdefghijkmnopqrstuwxyz';
const ADDRESS = /^(?:nano|xrb)_([13][13456789abcdefghijkmnopqrstuwxyz]{59})$/;

/** 1 XNO is 10^30 raw; a tag step is 10^-6 XNO */
export const XNO_TAG_STEP = 10n ** 24n;
export const XNO_MAX_TAG = 999;

/** nano_ (or legacy xrb_) address whose last 8 characters are the key's checksum */
export function isNanoAddress(value: string): boolean {
  const match = ADDRESS.exec(value);
  if (!match) return false;
  let bits = '';
  for (const character of match[1]!) bits += ALPHABET.indexOf(character).toString(2).padStart(5, '0');
  // 4 bits of padding, the 256-bit public key, a 40-bit checksum
  const bytes = Uint8Array.from(bits.slice(4).match(/.{8}/g)!, (byte) => parseInt(byte, 2));
  const checksum = blake2b(bytes.slice(0, 32), { dkLen: 5 }).reverse();
  return checksum.every((byte, i) => byte === bytes[32 + i]);
}

/** Same account, one spelling: nodes may answer with the legacy prefix */
export function normalizeNanoAddress(value: string): string {
  return value.replace(/^xrb_/, 'nano_');
}

/** Amount of one invoice: the price plus `tag` millionths of XNO */
export function nanoInvoiceAmount(priceRaw: bigint, tag: number): bigint {
  if (!Number.isInteger(tag) || tag < 1 || tag > XNO_MAX_TAG) throw new Error(`Invalid Nano tag: ${tag}`);
  return priceRaw + BigInt(tag) * XNO_TAG_STEP;
}

/** A tag whose amount is not in `used`, picked at random; null when all are taken */
export function freeNanoTag(priceRaw: bigint, used: Set<string>, random: (max: number) => number): number | null {
  const free: number[] = [];
  for (let tag = 1; tag <= XNO_MAX_TAG; tag++) {
    if (!used.has(nanoInvoiceAmount(priceRaw, tag).toString())) free.push(tag);
  }
  return free.length > 0 ? free[random(free.length)]! : null;
}

/** Nano node RPC ({"action": ...}); throws on transport errors and on an error answer */
export async function nanoRpc<T>(url: string, action: string, params: Record<string, unknown>): Promise<T> {
  const res = await fetch(trimSlash(url), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ action, ...params }),
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  if (!res.ok) throw new Error(`${action}: HTTP ${res.status}`);
  const body = (await res.json()) as (T & { error?: string }) | null;
  if (typeof body !== 'object' || body === null) throw new Error(`${action}: malformed RPC response`);
  if (body.error) throw new Error(`${action}: ${body.error}`);
  return body;
}

interface BlockInfo {
  amount: string;
  confirmed: string | boolean;
  subtype?: string;
  local_timestamp: string;
  contents: { link_as_account?: string };
}

/**
 * The payment for one invoice: a send of exactly `amount` raw to `address`,
 * made no earlier than `notBefore` (unix seconds), whether the wallet has
 * received it yet or not. `claimedElsewhere` tells whether another invoice
 * already counted a block, so one send never unlocks two accounts.
 */
export async function checkNanoPayment(
  rpcUrl: string,
  address: string,
  amount: bigint,
  notBefore: number,
  claimedElsewhere: (hash: string) => Promise<boolean>
): Promise<ChainReceipt> {
  const raw = amount.toString();
  const candidates = new Set<string>();

  const receivable = await nanoRpc<{ blocks: Record<string, { amount: string }> | '' }>(rpcUrl, 'receivable', {
    account: address,
    count: '100',
    threshold: raw,
    source: 'true',
  });
  for (const [hash, info] of Object.entries(receivable.blocks || {})) {
    if (info.amount === raw) candidates.add(hash);
  }

  let history: { type: string; subtype?: string; amount: string; link?: string }[] = [];
  try {
    const answer = await nanoRpc<{ history: typeof history | '' }>(rpcUrl, 'account_history', {
      account: address,
      count: '200',
      raw: 'true',
    });
    history = answer.history || [];
  } catch (err) {
    // An address that never received anything has no account yet
    if (!/Account not found/i.test((err as Error).message)) throw err;
  }
  for (const entry of history) {
    // With raw: true a state block reads type 'state', subtype 'receive' or 'open'
    const kind = entry.subtype ?? entry.type;
    if ((kind === 'receive' || kind === 'open') && entry.amount === raw && entry.link) {
      candidates.add(entry.link);
    }
  }

  const receipt: ChainReceipt = { confirmed: 0n, unconfirmed: 0n, txids: [] };
  if (candidates.size === 0) return receipt;

  const { blocks } = await nanoRpc<{ blocks: Record<string, BlockInfo> }>(rpcUrl, 'blocks_info', {
    hashes: [...candidates],
    json_block: 'true',
    include_not_found: 'true',
  });
  const recipient = normalizeNanoAddress(address);
  for (const [hash, block] of Object.entries(blocks ?? {})) {
    if (block.subtype !== 'send' || block.amount !== raw) continue;
    if (normalizeNanoAddress(block.contents?.link_as_account ?? '') !== recipient) continue;
    if (Number(block.local_timestamp) < notBefore) continue;
    if (await claimedElsewhere(hash)) continue;
    receipt.txids = [hash];
    if (String(block.confirmed) === 'true') {
      receipt.confirmed = amount;
      return receipt;
    }
    receipt.unconfirmed = amount;
  }
  return receipt;
}
