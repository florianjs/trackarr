import { randomUUID } from 'node:crypto';
import { and, asc, eq, gt, inArray, isNotNull, isNull, sql } from 'drizzle-orm';
import type { db } from '../db';
import {
  categories, federationLinks as links, federationOutbox as offers, federationSources as sources, panicState, settings,
  seedFingerprints, torrents as t, torrentStats,
} from '../db/schema';
import { canExchange, clearance, expired, localCanary, quarantine } from './canary';
import { diskChange, reserve, settle } from './capacity';
import { fence, ownedLink, Overloaded, recovered, type Lease } from './lease';
import { PANIC_LOCK_ID } from '../utils/panic';
import { MAX_TORRENT_BYTES } from '../../shared/utils/release/crossSeed';
import { advanceWindow, readWindow, resumeWindow } from './inventory';
import { BATCH, MAX_PENDING, MAX_RESPONSE, PAGE, catalogCopy, cursorSchema, readBatch, withdrawals,
  type Partner, type Query } from './protocol';

type Database = typeof db;
type Tx = Parameters<Parameters<Database['transaction']>[0]>[0];
export type Link = typeof links.$inferSelect;

// Show provenance without disclosing the partner's hostname or identity.
// Regular local uploads need no extra query.
export async function importedIds(database: Database | Tx, rows: { id: string; uploaderId: string | null }[]) {
  const ids = rows.filter(row => row.uploaderId === null).map(row => row.id);
  if (!ids.length) return new Set<string>();
  const matches = await database.select({ id: sources.torrentId }).from(sources)
    .where(inArray(sources.torrentId, ids));
  return new Set(matches.map(row => row.id));
}

// Only short DB work goes under this lock, never an HTTPS exchange. A policy
// change, panic or newer scan invalidates a batch already in transit.
export async function locked<T>(database: Database, run: (tx: Tx) => Promise<T>) {
  return database.transaction(async tx => {
    await tx.execute(sql`SELECT pg_advisory_xact_lock_shared(${PANIC_LOCK_ID})`);
    await tx.execute(sql`SELECT pg_advisory_xact_lock(7202623)`);
    const [guard] = await tx.execute(sql`
      SELECT EXISTS (SELECT FROM ${panicState} WHERE ${panicState.isEncrypted})
          OR EXISTS (SELECT FROM ${settings} WHERE ${settings.key} = 'federation_restore_hold') AS blocked
    `);
    if (guard?.blocked !== false) throw new Error('Federation locked');
    return run(tx);
  });
}

// Verify every active partner, including export-only sites. No outbound
// request under a DB lock, no stale result can reopen a suspended link.
export async function checkPartner(database: Database, peer: Partner, link: Lease, send: Exchange) {
  if (peer.id !== link.id) return false;
  const permitted = await locked(database, async tx => {
    const row = await ownedLink(tx,link);
    if (!row) return false;
    if (!await localCanary(tx)) { await quarantine(tx); return false; }
    if (expired(row)) { await quarantine(tx, row.id); return false; }
    return true;
  });
  if (!permitted) return false;
  const proof = clearance(await send(peer, { action: 'canary' }));
  return locked(database, async tx => {
    const row = await ownedLink(tx,link);
    if (!row) return false;
    if (!await localCanary(tx)) { await quarantine(tx); return false; }
    if (!proof || expired(proof) || expired(row) || (row.remoteEpoch && row.remoteEpoch !== proof.remoteEpoch)) {
      await quarantine(tx, row.id);
      return false;
    }
    await tx.update(links).set({
      ...proof, ...(!row.destination || (row.failureKind === 'canary' && !row.retryAt) ? recovered : {}),
      journalCursor: row.exports.length
        ? sql`federation_reconcile(${row.id}, ${row.journalCursor}, ${PAGE})` : '',
    }).where(eq(links.id, row.id));
    await fence(tx,link);
    return true;
  });
}

export const localUpload = and(eq(t.isApproved, true), eq(t.isActive, true), isNotNull(t.uploaderId));
export const metadataBytes = sql<number>`octet_length(${t.torrentData})`;
export const candidate = and(localUpload, sql`${metadataBytes} between 1 and ${MAX_TORRENT_BYTES}`);

export async function serve(database: Database, id: string, query: Query) {
  // A signed answer about the public canary stays available during panic.
  // Never send the statement, peer list or internal panic status.
  if (query.action === 'canary') {
    const [row] = await database.select({ state: links.state }).from(links).where(eq(links.id, id));
    if (row?.state === 'revoked') return null;
    return await localCanary(database) ?? { valid: false };
  }
  if (query.action === 'custody') return null; // Signed separately with the site's succession key.
  if (query.action === 'get') return sendBudgeted(database,id,query);
  return locked(database, async tx => {
    const [link] = await tx.select().from(links).where(eq(links.id, id));
    if (!link || !await canExchange(tx, link)) return null;
    const rows = query.inventory === 'audit' ? [] : await tx.select({ hash: offers.infoHash, epoch:offers.epoch }).from(offers)
      .innerJoin(t,eq(t.infoHash,offers.infoHash))
      .where(and(visible(link),gt(offers.infoHash,query.after))).orderBy(asc(offers.infoHash)).limit(PAGE + 1);
    const listed = rows.slice(0,PAGE);
    const stillShared = await tx.select({ hash: offers.infoHash, epoch: offers.epoch }).from(offers)
      .innerJoin(t,eq(t.infoHash,offers.infoHash))
      .where(and(visible(link),inArray(offers.infoHash,query.check)));
    const kept = new Map(stillShared.map(row => [row.hash,row.epoch]));
    return {
      ...(query.inventory ? { manifest: {
        after:query.after, count:listed.length, more:rows.length > PAGE, versions:listed.map(row=>row.epoch),
      } } : {}),
      hashes: listed.map(row => row.hash), withdrawn: query.check.filter(hash => !kept.has(hash)),
      ...(query.versioned ? { epochs: query.check.map(hash => kept.get(hash) ?? null) } : {}),
    };
  });
}

// Never use a journal entry alone as proof of authorization.
function visible(link: Link) {
  return and(eq(offers.linkId,link.id),eq(offers.offered,true),candidate,inArray(t.categoryId,link.exports));
}

type GetQuery = Extract<Query,{ action:'get' }>;

// Only a contiguous prefix is safe. The receiver advances exactly that far.
// Both sides budget the serialized response, including base64 and framing.
export function fitBatch<T extends {data:string|null|undefined}>(rows:T[],limit:number) {
  let bytes=2, useful=0;
  const items:T[]=[];
  for (const row of rows) {
    const cost=Buffer.byteLength(JSON.stringify(row))+(items.length?1:0);
    if (bytes+cost>limit) return {items,bytes,useful,needed:items.length?0:cost+2};
    items.push(row);
    bytes+=cost;
    if (row.data) useful+=Buffer.byteLength(row.data,'base64');
  }
  return {items,bytes,useful,needed:0};
}

async function sendBudgeted(database:Database,id:string,query:GetQuery) {
  const grant=await reserve(database,{side:'output',id,max:query.maxBytes ?? MAX_RESPONSE});
  let bytes=0,useful=0,needed=0;
  try {
    const rows=await serveCopies(database,id,query);
    if (!rows) return null;
    const batch=fitBatch(rows,grant.bytes);
    if (!batch.items.length) {
      // Only queue debt when the sender is the bottleneck.
      if (batch.needed<=(query.maxBytes ?? MAX_RESPONSE)) needed=batch.needed;
      throw new Overloaded('30');
    }
    bytes=batch.bytes;
    useful=batch.useful;
    return batch.items;
  } finally { await settle(database,grant,bytes,useful,!bytes,needed); }
}

async function receiveBudgeted(database:Database,peer:Partner,hashes:string[],send:Exchange) {
  const grant=await reserve(database,{side:'input',id:peer.id,max:MAX_RESPONSE});
  // Unknown transport failures may have delivered the entire response.
  let bytes=grant.bytes,useful=0,failed=true,needed=0;
  try {
    const value=await send(peer,{action:'get',hashes,versioned:true,maxBytes:grant.bytes});
    const cost=Buffer.byteLength(JSON.stringify(value));
    if (cost>grant.bytes) throw new Error('Exceeded negotiated federation capacity');
    bytes=cost;
    const copies=readBatch(value,hashes);
    useful=copies.reduce((sum,c)=>sum+(c.bytes?.length ?? 0),0);
    failed=false;
    return copies;
  } catch (error) {
    if (error instanceof Overloaded) {
      bytes=0;
      if (grant.bytes<MAX_RESPONSE) needed=MAX_RESPONSE;
    }
    throw error;
  } finally { await settle(database,grant,bytes,useful,failed,needed); }
}

// Separate DB snapshots keep the expensive validation outside the panic and
// policy locks. Only the exact revision read before validation can be released.
export async function serveCopies(database: Database, id: string, query: GetQuery,
  prepare: (bytes: Uint8Array, hash: string) => Copy | Promise<Copy> = catalogCopy) {
  const snapshot = await locked(database, async tx => {
    const [link] = await tx.select().from(links).where(eq(links.id,id));
    if (!link || !await canExchange(tx,link)) return null;
    const items: {hash:string; bytes:Buffer | null; revision?:bigint; epoch?:string}[] = [];
    let remaining = MAX_TORRENT_BYTES;
    for (const hash of query.hashes) {
      const [row] = await tx.select({ bytes:t.torrentData, revision:offers.revision, epoch:offers.epoch })
        .from(offers).innerJoin(t,eq(t.infoHash,offers.infoHash))
        .where(and(visible(link),eq(offers.infoHash,hash)));
      if (row?.bytes && row.bytes.length > remaining) break;
      remaining -= row?.bytes?.length ?? 0;
      items.push({hash,...(row ?? {bytes:null})});
    }
    return { generation:link.generation, items };
  });
  if (!snapshot) return null;
  const copies = await Promise.all(snapshot.items.map(async ({bytes,hash}) => {
    if (!bytes) return null;
    try { return Buffer.from((await prepare(bytes,hash)).torrent).toString('base64'); }
    catch { return null; }
  }));
  return locked(database, async tx => {
    const [link] = await tx.select().from(links).where(eq(links.id,id));
    if (!link || link.generation !== snapshot.generation || !await canExchange(tx,link)) return null;
    const rows = await tx.select({hash:offers.infoHash, revision:offers.revision, epoch:offers.epoch})
      .from(offers).innerJoin(t,eq(t.infoHash,offers.infoHash))
      .where(and(visible(link),inArray(offers.infoHash,query.hashes)));
    return snapshot.items.map(({hash,revision,epoch},i) => {
      const same = rows.some(row => row.hash === hash && row.revision === revision && row.epoch === epoch);
      const data = same ? copies[i] : null;
      return { hash, data, ...(query.versioned ? {epoch:data ? epoch : null} : {}) };
    });
  });
}

// Preserve deleted proposals as tombstones and never touch independent uploads.
// An imported row may have other authorized sources for the same info hash.
export async function withdraw(tx: Tx, ids: string[], hashes?: string[]) {
  if (!ids.length || hashes?.length === 0) return false;
  const changed = await tx.update(sources).set({ available: false }).where(and(
    inArray(sources.linkId, ids), eq(sources.available, true),
    hashes ? inArray(sources.infoHash, hashes) : undefined,
  ));
  if (!changed.count) return false;
  const rows = await tx.update(t).set({ isActive: false, isApproved: false }).where(and(
    inArray(t.id, tx.select({ id: sources.torrentId }).from(sources)
      .where(and(inArray(sources.linkId, ids), hashes ? inArray(sources.infoHash, hashes) : undefined))),
    eq(t.isActive, true), sql`${t.uploaderId} is null and not exists
      (select 1 from federation_sources s where s.torrent_id = ${t.id} and s.available)`,
  ));
  return rows.count > 0;
}

type Copy = ReturnType<typeof catalogCopy>;

// Local uploads can retain extra outer fields (comment, creator, etc.).
// Only the canonical private info dictionary establishes the same release.
export function sameRelease(bytes: Uint8Array | null, copy: Copy) {
  if (!bytes) return false;
  try {
    return Buffer.from(catalogCopy(bytes, copy.hash).torrent).equals(Buffer.from(copy.torrent));
  } catch { return false; }
}
export async function stage(tx: Tx, link: Pick<Link,'id'|'destination'>, copy: Copy, offerEpoch: string) {
  const [existing] = await tx.select({ id: t.id, uploader: t.uploaderId, bytes: t.torrentData })
    .from(t).where(eq(t.infoHash, copy.hash)).for('update');
  // Recheck after locking the listing. A moderator may have deleted it
  // while a second partner was serving the same hash over HTTPS.
  const prior = await tx.select({ id:sources.torrentId }).from(sources)
    .where(eq(sources.infoHash,copy.hash));
  if (prior.some(row => row.id !== existing?.id)) return false;
  const id = existing?.id ?? randomUUID();
  if (existing) {
    if (!sameRelease(existing.bytes,copy)) return false;
    if (existing.uploader === null) {
      // Never adopt an unrelated ownerless row. A previous withdrawal
      // cleared approval and requires fresh local moderation.
      if (!prior.length) return false;
      await tx.update(t).set({ isActive:true }).where(and(eq(t.id,id),eq(t.isActive,false)));
    }
    // A local upload keeps all fields and counters. Only add provenance.
  } else {
    const [inserted] = await tx.insert(t).values({
      id, infoHash: copy.hash, name: copy.name, size: copy.size, categoryId: link.destination,
      torrentData: Buffer.from(copy.torrent), isApproved: false, isActive: true, uploaderId: null,
    }).onConflictDoNothing().returning({ id: t.id });
    if (!inserted) return false;
    await diskChange(tx,copy.torrent.length);
    await tx.insert(seedFingerprints).values({ infoHash: copy.hash, fingerprint: copy.fingerprint });
    await tx.insert(torrentStats).values({ infoHash: copy.hash });
  }
  await tx.insert(sources).values({
    id: randomUUID(), linkId: link.id, infoHash: copy.hash, torrentId: id, offerEpoch,
  }).onConflictDoUpdate({ target: [sources.linkId, sources.infoHash], set: { available: true, offerEpoch } });
  return true;
}

export type Exchange = (peer: Partner, query: Query) => Promise<unknown>;

export async function pull(database: Database, peer: Partner, link: Lease, send: Exchange, invalidate: () => void) {
  if (peer.id !== link.id || !link.destination) return false;
  const authorized = () => locked(database, async tx => {
    const current = await ownedLink(tx,link);
    if (!current || current.appliedPages !== link.appliedPages || !await canExchange(tx,current)) return false;
    // A malformed local bookmark starts a fresh scan. Its absence is never
    // evidence that any particular source was withdrawn.
    if (!cursorSchema.safeParse(link.cursor).success || !cursorSchema.safeParse(link.auditCursor).success) {
      await tx.update(links).set({cursor:'', auditCursor:'', inventoryPage:null}).where(eq(links.id,link.id));
      await fence(tx,link);
      return false;
    }
    return true;
  });
  if (!await authorized()) return false;
  const audit = await database.select({ hash: sources.infoHash, epoch:sources.offerEpoch }).from(sources).where(and(
    eq(sources.linkId, link.id), eq(sources.available, true), gt(sources.infoHash, link.auditCursor),
  )).orderBy(asc(sources.infoHash)).limit(PAGE);
  const check = audit.map(row => row.hash);
  const auditOnly=!link.catalogueDue;
  if (auditOnly && !check.length && !link.auditCursor) return false;
  const cached = resumeWindow(link.inventoryPage,link.cursor);
  const response = await send(peer, {
    action:'list', after:link.cursor, check, versioned:true, inventory:cached || auditOnly ? 'audit' : 'page',
  });
  const { page, window } = readWindow(response,link.cursor,cached);
  const removed = withdrawals(audit,page);
  const hashes = window.items.map(item => item.hash);
  const expected = new Map(window.items.map(item => [item.hash,item.epoch]));

  // Apply authenticated withdrawals before fetching any new objects. A failed
  // GET must not delay removal or advance the independent download cursor.
  const auditCursor = check.length === PAGE ? check[check.length - 1]! : '';
  if (removed.length || auditCursor !== link.auditCursor) {
    const result = await locked(database, async tx => {
      const current = await ownedLink(tx,link);
      if (!current || current.auditCursor !== link.auditCursor || current.appliedPages !== link.appliedPages ||
          !await canExchange(tx,current)) return null;
      const changed = await withdraw(tx,[link.id],removed);
      await tx.update(links).set({auditCursor}).where(eq(links.id,link.id));
      await fence(tx,link);
      return changed;
    });
    if (result === null) return false;
    if (result) invalidate();
  }

  if (auditOnly) return true;
  const known = await database.select({ hash: sources.infoHash, linkId: sources.linkId, available: sources.available, id: t.id })
    .from(sources).leftJoin(t, eq(t.id, sources.torrentId))
    .where(inArray(sources.infoHash, hashes));
  // An explicit moderation deletion blocks recreation through a different partner too.
  const skip = new Set(known.filter(row => !row.id || (row.linkId === link.id && row.available)).map(row => row.hash));
  // Reappearing offers get their own subsequent moderation pass.
  for (const hash of removed) skip.add(hash);
  // A local duplicate is checked once per partner before we record its
  // source. An available source is skipped on subsequent scans.
  const pending = await database.select({ id: sources.id }).from(sources).innerJoin(t, eq(t.id, sources.torrentId))
    .where(and(eq(sources.linkId, link.id), eq(sources.available, true), eq(t.isActive, true),
      eq(t.isApproved, false), isNull(t.uploaderId))).limit(MAX_PENDING);
  const room = MAX_PENDING - pending.length;
  const wanted = hashes.filter(hash => !skip.has(hash)).slice(0, Math.min(BATCH, room));
  if (wanted.length && !await authorized()) return false;
  const objects = wanted.length
    ? await receiveBudgeted(database,peer,wanted,send) : [];
  const copies: {copy:Copy; epoch:string}[] = [];
  for (const object of objects) {
    if (!object.bytes || !object.epoch || object.epoch !== expected.get(object.hash)) continue;
    try {
      const bytes = object.bytes;
      const copy = catalogCopy(bytes, object.hash);
      if (bytes.equals(Buffer.from(copy.torrent))) copies.push({copy,epoch:object.epoch});
    } catch { /* Count this item as skipped, never submit it to moderation. */ }
  }

  for (const object of objects) skip.add(object.hash);
  const progress = advanceWindow(window,skip);
  return locked(database, async tx => {
    const current = await ownedLink(tx,link);
    if (!current || current.cursor !== link.cursor || current.auditCursor !== auditCursor ||
        current.appliedPages !== link.appliedPages) return false;
    if (!await canExchange(tx, current)) return false;
    const [category] = await tx.select({ id: categories.id }).from(categories)
      .where(eq(categories.id, link.destination!));
    if (!category) throw new Error('Destination removed');
    let accepted = 0;
    for (const {copy,epoch} of copies) {
      if (await stage(tx,current,copy,epoch)) accepted++;
    }
    await tx.update(links).set({
      ...recovered, ...progress, appliedPages: current.appliedPages + 1,
      ...(progress.cursor==='' && !progress.inventoryPage ? {scanAt:new Date()} : {}),
      syncedAt: new Date(), skipped: objects.length - accepted,
    }).where(eq(links.id, link.id));
    await fence(tx,link);
    return true;
  });
}
