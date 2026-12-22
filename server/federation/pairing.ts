import {
  createHash, createHmac, createPrivateKey, createPublicKey, diffieHellman,
  generateKeyPairSync, hkdfSync, randomUUID,
} from 'node:crypto';
import { and, eq, gt, isNotNull, lte } from 'drizzle-orm';
import { z } from 'zod';
import type { db } from '../db';
import {
  federationInvitations as invites, federationCredentials as credentials, federationLinks as links,
} from '../db/schema';
import { decrypt, encrypt } from '../utils/panic';
import { sessionSecretProblem } from '../utils/sessionSecret';
import { locked } from './catalog';
import { MAX_PARTNERS, parsePartners, validAddress, validDomain, type Partner } from './protocol';

const lifetime = 15 * 60_000;
const domain = z.string().refine(validDomain);
const code = z.string().trim().min(1).max(1024).regex(/^[A-Za-z0-9_-]+$/);
const ticket = z.object({
  v: z.literal(1), id: z.uuid(), from: domain, to: domain,
  expires: z.number().int().positive(), publicKey: z.string().length(59),
}).strict();
const localInvite = z.object({
  ticket, address: z.string().refine(validAddress), privateKey: z.string(),
}).strict();
export const pairingSchema = z.discriminatedUnion('action', [
  z.object({ action: z.literal('invite'), from: domain, to: domain, address: z.string().refine(validAddress) }).strict(),
  z.object({ action: z.literal('cancel'), id: z.uuid() }).strict(),
  z.object({ action: z.literal('pair'), id: z.uuid(), code,
    fingerprint: z.string().max(40).transform(v => v.replace(/[ -]/g, '').toLowerCase())
      .pipe(z.string().regex(/^[a-f0-9]{20}$/)),
  }).strict(),
]);

type Database = typeof db;
type Reader = Pick<Database, 'select'>;
type Invitation = typeof invites.$inferSelect;
type Credential = typeof credentials.$inferSelect;

function wrappingKey(secret: string, context: string) {
  if (sessionSecretProblem(secret)) throw new Error('Missing application secret');
  return createHmac('sha256', secret).update('trackarr.federation.storage.v1:' + context).digest();
}

function encode(value: z.infer<typeof ticket>) {
  return Buffer.from(JSON.stringify(value)).toString('base64url');
}

function fingerprint(value: string) {
  return createHash('sha256').update(value).digest('hex').slice(0, 20);
}

function openInvite(row: Invitation, secret: string) {
  if (!row.sealed) return null;
  try {
    const local = localInvite.parse(JSON.parse(decrypt(row.sealed, wrappingKey(secret, 'invite:' + row.id))));
    return local.ticket.id === row.id && local.ticket.expires === row.expiresAt.getTime() ? local : null;
  } catch { return null; }
}

function openPeer(row: Credential, secret: string) {
  try {
    const [peer] = parsePartners(decrypt(row.sealed, wrappingKey(secret, 'link:' + row.linkId)));
    if (peer && peer.id === row.linkId && peer.channel === row.channel) return peer;
  } catch { /* Rotated site secret. Keep the link visible for revocation. */ }
  return null;
}

export async function incomingPeer(database: Database, secret: string, channel: string) {
  const [row] = await database.select().from(credentials).where(eq(credentials.channel, channel));
  return row ? openPeer(row, secret) : null;
}

export async function loadPeers(database: Reader, secret: string, manual: Partner[]) {
  const rows = await database.select().from(credentials);
  const peers = [...manual];
  let invalid = false;
  for (const row of rows) {
    const peer = openPeer(row, secret);
    if (!peer || peers.length >= MAX_PARTNERS || peers.some(p => p.host === peer.host || p.channel === peer.channel)) {
      invalid = true;
      continue;
    }
    peers.push(peer);
  }
  return { peers, invalid };
}

// Only the public half leaves the server. An unreadable row can still be cancelled.
export async function pendingInvites(database: Reader, secret: string) {
  const rows = await database.select().from(invites)
    .where(and(isNotNull(invites.sealed), gt(invites.expiresAt, new Date())));
  return rows.map(row => {
    const local = openInvite(row, secret);
    const value = local ? encode(local.ticket) : '';
    return {
      id: row.id, expiresAt: row.expiresAt.toISOString(), code: value,
      fingerprint: value ? fingerprint(value) : '', from: local?.ticket.from ?? '',
      to: local?.ticket.to ?? '', address: local?.address ?? '',
    };
  });
}

// Each administrator independently pins the other endpoint. Neither public
// code chooses a destination. Bind key derivation to the two exact tickets.
function agree(local: z.infer<typeof localInvite>, value: string, check: string, now: number) {
  try {
    const remote = ticket.parse(JSON.parse(Buffer.from(value, 'base64url').toString()));
    if (encode(remote) !== value || fingerprint(value) !== check ||
        remote.expires <= now || remote.expires > now + lifetime + 60_000 ||
        remote.id === local.ticket.id || remote.publicKey === local.ticket.publicKey ||
        remote.to !== local.ticket.from || remote.from !== local.ticket.to) return null;
    const publicKey = createPublicKey({ key: Buffer.from(remote.publicKey, 'base64url'), type: 'spki', format: 'der' });
    if (publicKey.asymmetricKeyType !== 'x25519' ||
        publicKey.export({ type: 'spki', format: 'der' }).toString('base64url') !== remote.publicKey) return null;
    const privateKey = createPrivateKey({ key: Buffer.from(local.privateKey, 'base64'), type: 'pkcs8', format: 'der' });
    const salt = createHash('sha256').update([value, encode(local.ticket)].sort().join('.')).digest();
    const shared = diffieHellman({ privateKey, publicKey });
    const key = Buffer.from(hkdfSync('sha256', shared, salt, 'trackarr.catalog.pair.v1', 32));
    return { remote, config: [local.ticket.to, local.address, key.toString('hex')].join('@') };
  } catch { return null; }
}

export async function changePairing(database: Database, secret: string, manual: Partner[],
  change: z.infer<typeof pairingSchema>) {
  return locked(database, async tx => {
    const now = Date.now();
    await tx.delete(invites).where(lte(invites.expiresAt, new Date(now)));
    if (change.action === 'cancel') {
      const removed = await tx.delete(invites).where(and(eq(invites.id, change.id), isNotNull(invites.sealed)))
        .returning({ id: invites.id });
      return removed.length === 1;
    }
    const { peers, invalid } = await loadPeers(tx, secret, manual);
    if (invalid || peers.length >= MAX_PARTNERS) return false;
    if (change.action === 'invite') {
      const { from, to, address } = change;
      const pending = await pendingInvites(tx, secret);
      if (from === to || pending.length + peers.length >= MAX_PARTNERS ||
          peers.some(p => p.host === to) || pending.some(p => p.to === to)) return false;
      const { publicKey, privateKey } = generateKeyPairSync('x25519');
      const id = randomUUID();
      const expires = now + lifetime;
      const local = {
        ticket: { v: 1, id, from, to, expires, publicKey: publicKey.export({ type: 'spki', format: 'der' }).toString('base64url') },
        address, privateKey: privateKey.export({ type: 'pkcs8', format: 'der' }).toString('base64'),
      };
      const sealed = encrypt(JSON.stringify(local), wrappingKey(secret, 'invite:' + id));
      await tx.insert(invites).values({ id, sealed, expiresAt: new Date(expires) });
      return true;
    }
    const [row] = await tx.select().from(invites).where(eq(invites.id, change.id));
    const local = row && openInvite(row, secret);
    if (!local || peers.some(p => p.host === local.ticket.to)) return false;
    const result = agree(local, change.code, change.fingerprint, now);
    if (!result) return false;
    const [peer] = parsePartners(result.config);
    if (!peer || peers.some(p => p.channel === peer.channel)) return false;
    const consumed = await tx.insert(invites).values({
      id: result.remote.id, expiresAt: new Date(result.remote.expires),
    }).onConflictDoNothing().returning({ id: invites.id });
    if (!consumed.length) return false;
    await tx.delete(invites).where(eq(invites.id, row.id));
    await tx.insert(links).values({ id: peer.id, state: 'ready', exports: [], generation: randomUUID() });
    const sealed = encrypt(result.config, wrappingKey(secret, 'link:' + peer.id));
    await tx.insert(credentials).values({ linkId: peer.id, channel: peer.channel, sealed });
    return true;
  });
}
