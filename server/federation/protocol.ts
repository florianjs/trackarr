import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { isIPv4 } from 'node:net';
import { z } from 'zod';
import { BATCH } from '../../shared/utils/federationLimits';
import { MAX_TORRENT_BYTES, prepareSeed } from '../../shared/utils/release/crossSeed';
import { outboundUrlProblem } from '../utils/schemas';
import { readOptionalSecret } from '../utils/secrets';
import { isDemoMode } from '../utils/demo';

export const PAGE = 64;
export { BATCH, INTERVAL } from '../../shared/utils/federationLimits';
export const MAX_RESPONSE = 7 * 1024 * 1024;

// Per partner, so a busy neighbour cannot fill another's review queue.
export const MAX_PENDING = 100;
const hash = z.string().regex(/^[0-9a-f]{40}$/);
export const cursorSchema = z.union([hash, z.literal('')]);
export class InvalidPage extends Error {}
const hex = z.string().regex(/^[0-9a-f]{64}$/);
export const requestSchema = z.discriminatedUnion('action', [
  z.object({ action: z.literal('canary') }).strict(),
  z.object({ action: z.literal('custody'), id:z.uuid(), challenge:z.uuid(),
    withdrawal:z.string().max(1200).optional() }).strict(),
  z.object({ action: z.literal('list'), after: cursorSchema, check: z.array(hash).max(PAGE), versioned: z.literal(true).optional(),
    inventory: z.enum(['page','audit']).optional() }).strict(),
  z.object({ action: z.literal('get'), hashes: z.array(hash).min(1).max(BATCH), versioned: z.literal(true).optional(),
    maxBytes:z.number().int().min(1024).max(MAX_RESPONSE).optional() }).strict(),
]);
export type Query = z.infer<typeof requestSchema>;
// A source that predates the journal belongs to the initial snapshot.
export const BASELINE = '00000000-0000-0000-0000-000000000000';
export const epoch = z.union([z.uuid(), z.literal(BASELINE)]);
export const pageSchema = z.object({
  hashes: z.array(hash).max(PAGE), withdrawn: z.array(hash).max(PAGE),
  epochs: z.array(epoch.nullable()).max(PAGE),
}).strict();
const objectSchema = z.object({
  hash, data: z.string().max(MAX_RESPONSE).nullable(), epoch: epoch.nullable(),
}).strict();
export const batchSchema = z.array(objectSchema).max(BATCH);

// Order and identity are mandatory. Once a response is bound to the
// requested prefix, an invalid object can be skipped independently.
export function readBatch(value: unknown, wanted: string[]) {
  const values = z.array(z.unknown()).min(1).max(BATCH).parse(value);
  let remaining = MAX_TORRENT_BYTES;
  return values.map((entry,i) => {
    const { hash: id } = z.object({ hash }).parse(entry);
    if (id !== wanted[i]) throw new InvalidPage('Inconsistent catalog response');
    const invalid = { hash:id, bytes:null, epoch:null };
    const item = objectSchema.safeParse(entry);
    if (!item.success || !item.data.data || !item.data.epoch) return invalid;
    const bytes = Buffer.from(item.data.data,'base64');
    if (!bytes.length || bytes.toString('base64') !== item.data.data) return invalid;
    if (bytes.length > remaining) throw new InvalidPage('Oversized catalog batch');
    remaining -= bytes.length;
    return { hash:id, bytes, epoch:item.data.epoch };
  });
}

// A hidden withdrawal must be applied even if the same hash is already
// offered again. Never treat a missing or inconsistent response as a deletion.
export function withdrawals(check: {hash:string; epoch:string | null}[], page: z.infer<typeof pageSchema>) {
  const absent = new Set(page.withdrawn);
  if (page.epochs.length !== check.length || absent.size !== page.withdrawn.length ||
      page.withdrawn.some(hash => !check.some(item => item.hash === hash) || page.hashes.includes(hash))) {
    throw new InvalidPage('Inconsistent catalog audit');
  }
  return check.filter((row,i) => {
    const current = page.epochs[i];
    if ((current === null) !== absent.has(row.hash)) throw new InvalidPage('Inconsistent catalog epoch');
    return current !== (row.epoch ?? BASELINE);
  }).map(row => row.hash);
}

export type Partner = { id: string; host: string; address: string; key: Buffer; channel: string };

function mac(key: Buffer, message: string) {
  return createHmac('sha256', key).update('trackarr.catalog.v1\n').update(message).digest('hex');
}

export const MAX_PARTNERS = 8;
export function validDomain(host: string) {
  return /^[a-z0-9.-]{1,253}$/.test(host) &&
    host.split('.').every(s => s.length > 0 && s.length <= 63 && !s.startsWith('-') && !s.endsWith('-')) &&
    /[a-z]/.test(host.split('.').at(-1)!) && !outboundUrlProblem('https://' + host);
}

export function validAddress(address: string) {
  return isIPv4(address) && !outboundUrlProblem('https://' + address);
}

// Pin both the IP and the TLS name. Never resolve a destination from a torrent or invitation.
export function parsePartners(value: string): Partner[] {
  if (!value.trim()) return [];
  const partners: Partner[] = [];
  for (const entry of value.split(',')) {
    const [host, address, secret, ...extra] = entry.trim().split('@');
    if (!host || !address || !secret || extra.length || !hex.safeParse(secret).success ||
        !validDomain(host) || !validAddress(address)) {
      throw new Error('Invalid federation configuration');
    }
    const key = Buffer.from(secret, 'hex');
    const channel = mac(key, 'channel');
    if (partners.length >= MAX_PARTNERS || partners.some(p => p.channel === channel || p.host === host)) {
      throw new Error('Duplicate or excessive federation partners');
    }
    partners.push({ host, address, key, channel, id: mac(key, 'partner:' + host) });
  }
  return partners;
}

export function federationDisabled() {
  return isDemoMode() || process.env.FEDERATION_DISABLED === 'true';
}

export function partners() {
  if (isDemoMode()) return [];
  return parsePartners(readOptionalSecret('FEDERATION_PEERS') || '');
}

// Both peers must accept the same complete catalogue profile before data
// flows. Never retry a rejected request without epochs, audits or byte limits.
export const CATALOGUE_PROFILE = 'catalogue-v1';
export const envelope = z.object({
  profile: z.literal(CATALOGUE_PROFILE),
  channel: hex, nonce: hex, time: z.number().int().positive(),
  query: requestSchema, proof: hex,
}).strict();
type Message = z.infer<typeof envelope>;

export function issue(peer: Partner, query: Query): Message {
  const nonce = randomBytes(32).toString('hex');
  const time = Date.now();
  const profile = CATALOGUE_PROFILE;
  const proof = mac(peer.key, JSON.stringify(['request', profile, nonce, time, query]));
  return { profile, channel: peer.channel, nonce, time, query, proof };
}

export function authentic(peer: Partner, message: Message) {
  const { profile, nonce, time, query, proof } = message;
  if (profile !== CATALOGUE_PROFILE) return false;
  if (peer.channel !== message.channel || Math.abs(Date.now() - time) > 60_000) return false;
  const expected = mac(peer.key, JSON.stringify(['request', profile, nonce, time, query]));
  return timingSafeEqual(Buffer.from(proof), Buffer.from(expected));
}

export function responseProof(peer: Partner, nonce: string, body: string) {
  return mac(peer.key, 'response:' + CATALOGUE_PROFILE + ':' + nonce + ':' + body);
}

// Only the canonical private v1 info dictionary may cross the boundary.
// Local announce URLs, descriptions, artwork, counters and uploader stay here.
export function catalogCopy(bytes: Uint8Array, expected: string) {
  if (bytes.length > MAX_TORRENT_BYTES) throw new Error('Oversized metadata');
  const result = prepareSeed(bytes, 'rescue', '');
  if (result.hash !== expected || result.original !== expected || result.name.length > 255) {
    throw new Error('Incompatible metadata');
  }
  return result;
}
