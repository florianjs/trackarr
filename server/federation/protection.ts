import { randomUUID } from 'node:crypto';
import { and, desc, eq, inArray, isNotNull, lte, sql } from 'drizzle-orm';
import { z } from 'zod';
import type { db } from '../db';
import {
  federationCoverage as coverage, federationLinks as links, federationOutbox as journal,
  federationVault as vault, federationWatches as watches, successionCases as cases,
  successionIdentity as keys, torrents,
} from '../db/schema';
import { canExchange, expired, localCanary } from './canary';
import { locked, metadataBytes, type Exchange, type Link } from './catalog';
import { fence, ownedLink, type Lease } from './lease';
import { catalogCopy, federationDisabled, type Partner, type Query } from './protocol';
import { FRESH, independent, verifyReceipt, type Receipt, type Scope, type Tx, type Watch } from './receipts';
import { custody } from './succession';
import { checkIllustrations, localImages, sourceDigest } from './artwork';
import {
  HOUR, MAX_BYTES, attest, checksum, fingerprint, grantSchema, insist, noticeSchema,
  openShipment, openSite, shipmentSchema, verifyGrant, verifyNotice, type Grant, type Site,
} from './successionProof';

type Database=typeof db;
type Challenge=Extract<Query,{action:'custody'}>;
export const depositSchema=z.object({grant:grantSchema,shipment:shipmentSchema}).strict();

export async function identityAt(tx:Tx,secret:string) {
  const [key]=await tx.select().from(keys).where(eq(keys.id,1));
  insist(key);
  return openSite(key,secret);
}

export async function dossier(tx:Tx,id:string) {
  const [standard]=await tx.select().from(cases).where(eq(cases.id,id));
  const [deposit]=await tx.select().from(vault).where(eq(vault.id,id));
  const row=standard ?? deposit;
  insist(row && !(standard && deposit));
  const scope:Scope=standard?'mandate':'storage';
  const grant=grantSchema.parse(JSON.parse(row.mandate));
  insist(grant.body.id===id);
  verifyGrant(grant,grant.body.origin,scope);
  return {grant,scope,withdrawal:row.withdrawal,custodyLink:row.custodyLink,
    torrentId:deposit?.torrentId,released:deposit?.released,packet:deposit?.packet};
}

export function storageDecision(grant:Grant) {
  return {grant:fingerprint(grant),targets:grant.body.keepers,hashes:grant.body.items.map(i=>i.hash)};
}

// Decrypt the actual committed packet and reconstruct the canonical metadata.
// A valid envelope or a database row alone does not count as a readable copy.
export async function readDeposit(site:Site,grant:Grant,shipment:ReturnType<typeof shipmentSchema.parse>) {
  const {objects}=openShipment(site,storageDecision(grant),shipment,[grant.body.origin]);
  const item=grant.body.items[0]!;
  insist(objects.length===1 && grant.body.items.length===1);
  const object=objects[0]!;
  insist(object.hash===item.hash && object.bytes.length<=MAX_BYTES);
  const torrent=item.artwork ? await checkIllustrations(object.bytes,item.artwork) : object.bytes;
  insist(checksum(torrent)===item.digest && Buffer.from(catalogCopy(torrent,item.hash).torrent).equals(torrent));
  return {hash:item.hash,bytes:object.bytes.length};
}

export async function answerChallenge(database:Database,secret:string,linkId:string,q:Challenge) {
  return locked(database,async tx=>{
    const [link]=await tx.select().from(links).where(eq(links.id,linkId));
    insist(link && await canExchange(tx,link));
    const {grant,scope,withdrawal,custodyLink,packet}=await dossier(tx,q.id);
    const site=await identityAt(tx,secret);
    insist(custodyLink===linkId && grant.body.keepers.includes(site.publicKey));
    if (q.withdrawal) {
      const notice=noticeSchema.parse(JSON.parse(q.withdrawal));
      verifyNotice(grant,notice);
      if (scope==='storage') {
        await tx.update(vault).set({withdrawal:q.withdrawal,packet:null}).where(eq(vault.id,q.id));
      } else {
        await tx.update(cases).set({withdrawal:q.withdrawal}).where(eq(cases.id,q.id));
      }
    }
    const withdrawn=!!(withdrawal || q.withdrawal);
    let hashes:string[]=[];
    if (!withdrawn && Date.now()<grant.body.until && link.destination) {
      if (scope==='mandate') {
        const {report}=await custody(tx,grant,linkId,site.publicKey);
        hashes=report.filter(r=>r.reason==='eligible').map(r=>r.hash);
      } else if (packet) {
        try { hashes=[(await readDeposit(site,grant,shipmentSchema.parse(JSON.parse(packet)))).hash]; }
        catch { /* A damaged deposit must supersede the last positive report. */ }
      }
    }
    return attest(site,'receipt',{challenge:q.challenge,grant:fingerprint(grant),keeper:site.publicKey,
      scope,checked:Date.now(),hashes,withdrawn});
  });
}

function proof(w:Watch,link:Link|undefined,grant:Grant,scope:Scope,now:number) {
  if (!w.receipt || !w.checked) return null;
  try {
    const input=JSON.parse(w.receipt);
    const receipt=verifyReceipt(input,grant,scope,w.slot,input.body.challenge,w.checked.getTime());
    if (receipt.body.withdrawn) return receipt;
    if (now>=Math.min(receipt.body.checked,w.checked.getTime())+FRESH || link?.state!=='active' ||
        link.generation!==w.generation || !link.remoteEpoch || !link.canaryUntil || expired(link,now)) return null;
    return receipt;
  } catch { return null; }
}

export async function progress(tx:Tx,id:string,record=false,publishing=false) {
  const {grant,scope,withdrawal,released,torrentId}=await dossier(tx,id);
  const pair=await tx.select().from(watches).where(eq(watches.caseId,id)).orderBy(watches.slot);
  insist(pair.length===2 && pair[0]!.slot===0 && pair[1]!.slot===1);
  const localLinks=await tx.select().from(links).where(inArray(links.id,pair.map(w=>w.linkId)));
  const channels=pair.map(w=>localLinks.find(l=>l.id===w.linkId));
  const now=Date.now();
  const receipts=pair.map((w,i)=>proof(w,channels[i],grant,scope,now));
  const acknowledgements=receipts.filter(r=>r?.body.withdrawn).length;
  const revoked=!!withdrawal || acknowledgements>0;
  const allowed=!federationDisabled() && !!await localCanary(tx);
  const distinct=independent(pair);
  // Serialize the cached diagnosis with attachment invalidation. An edit
  // committed during a recheck must not be overwritten by a stale success.
  const records=tx.select().from(coverage).where(eq(coverage.caseId,id));
  const rows=await (record ? records.for('update') : records);
  const results=[];
  for (const item of grant.body.items) {
    const entry=rows.find(r=>r.hash===item.hash);
    insist(entry && entry.revision===fingerprint(item));
    const [row]=await tx.select({id:torrents.id,category:torrents.categoryId,approved:torrents.isApproved,hold:torrents.storageHold,
      bytes:sql<Buffer|null>`case when ${metadataBytes} <= ${MAX_BYTES} then ${torrents.torrentData} end`})
      .from(torrents).where(and(eq(torrents.infoHash,item.hash),eq(torrents.isActive,true),isNotNull(torrents.uploaderId)));
    const offers=scope==='storage'?[]:await tx.select().from(journal).where(and(eq(journal.infoHash,item.hash),
      inArray(journal.linkId,pair.map(w=>w.linkId)),eq(journal.offered,true)));
    const epochs=pair.map(w=>offers.find(o=>o.linkId===w.linkId)?.epoch);
    let digest:string|undefined;
    try { if (row?.bytes) digest=checksum(catalogCopy(row.bytes,item.hash).torrent); } catch { /* invalid copy */ }
    let intact=true;
    if (item.artwork && row) {
      const [listing]=await tx.select({id:torrents.id,poster:torrents.poster,banner:torrents.banner,description:torrents.description})
        .from(torrents).where(eq(torrents.id,row.id));
      try {
        intact=!!listing && sourceDigest(await localImages(tx,listing,publishing))===item.artwork.source;
      } catch { intact=false; }
    }
    const current=intact && !!row && !!row.category && channels.every(l=>l?.exports.includes(row.category!)) &&
      digest===item.digest && (scope==='storage' ? (row.id===torrentId && (released ? row.approved : !row.approved && row.hold===id))
      : row.approved && item.epochs.every((epoch,i)=>epochs[i]===epoch));
    const revision=scope==='mandate' && digest && epochs.every(Boolean)
      ? fingerprint({hash:item.hash,digest,epochs}) : current ? entry.revision : null;
    const copies=receipts.filter(r=>r?.body.hashes.includes(item.hash)).length;
    const state=revoked?'withdrawn':now>=grant.body.until?'expired':!current?'changed':!allowed?'paused':
      !distinct?'shared':copies===2?'verified':entry.confirmed?'lost':'waiting';
    if (record) {
      const oldest=Math.min(...receipts.map((r,i)=>Math.min(r?.body.checked ?? 0,pair[i]!.checked?.getTime() ?? 0)));
      const validUntil=state==='verified'?new Date(Math.min(grant.body.until,oldest+FRESH)):null;
      await tx.update(coverage).set({validUntil,closed:acknowledgements===2,diagnosis:state,
        copies:current && allowed && !revoked && now<grant.body.until ? copies : 0,
        mandateUntil:new Date(grant.body.until),
        ...(validUntil?{confirmed:new Date(now)}:{})}).where(eq(coverage.id,entry.id));
    }
    const [last]=await tx.select().from(coverage).where(and(eq(coverage.hash,item.hash),isNotNull(coverage.confirmed)))
      .orderBy(desc(coverage.confirmed)).limit(1);
    results.push({hash:item.hash,state,revision,expected:entry.revision,
      copies:current && allowed && !revoked && now<grant.body.until ? copies : 0,
      images:item.artwork?.images.length ?? 0,
      confirmed:last?.confirmed?.getTime() ?? null,previous:last?.revision ?? null});
  }
  return {id,scope,released:!!released,acknowledgements,results,
    checks:pair.map((w,i)=>({operator:w.operator,zone:w.zone,checked:w.checked?.getTime() ?? null,
      hashes:receipts[i]?.body.hashes ?? [],withdrawn:!!receipts[i]?.body.withdrawn}))};
}

// Dashboard query only reads small state rows. The detail view also verifies
// receipts and current local metadata before presenting a positive status.
export async function protectionAlert(database:Database) {
  if (federationDisabled()) return false;
  const [row]=await database.select({id:coverage.id}).from(coverage)
    .innerJoin(watches,eq(watches.caseId,coverage.caseId))
    .leftJoin(links,eq(links.id,watches.linkId))
    .where(and(eq(coverage.closed,false),sql`(
      ${coverage.validUntil} is null or ${coverage.validUntil} <= timezone('UTC',now())
      or ${links.state} is distinct from 'active' or ${links.generation} is distinct from ${watches.generation}
      or ${links.canaryUntil} is null or ${links.canaryUntil} <= timezone('UTC',now())
    )`)).limit(1);
  if (row) return true;
  const [untracked]=await database.select({hash:journal.infoHash}).from(journal)
    .innerJoin(links,eq(journal.linkId,links.id))
    .where(and(eq(journal.offered,true),sql`${links.state} <> 'revoked'`,
      sql`not exists(select from federation_coverage c where c.hash=${journal.infoHash} and not c.closed)`))
    .limit(1);
  return !!untracked;
}

export type ProtectionReport=Awaited<ReturnType<typeof progress>>;

// Reserve one rotating check per channel. The HTTPS exchange never holds a
// database lock. The original lease, link generation and challenge fence the write.
export async function auditCustody(database:Database,peer:Partner,lease:Lease,send:Exchange) {
  if (federationDisabled() || peer.id!==lease.id) return;
  const request=await locked(database,async tx=>{
    const link=await ownedLink(tx,lease);
    if (!link || !await canExchange(tx,link)) return;
    const [w]=await tx.select().from(watches).where(and(eq(watches.linkId,peer.id),lte(watches.due,new Date(Date.now()))))
      .orderBy(watches.due,watches.id).limit(1);
    if (!w) return;
    const {grant,scope,withdrawal}=await dossier(tx,w.caseId);
    await tx.update(watches).set({due:new Date(Date.now()+300_000)}).where(eq(watches.id,w.id));
    if (!withdrawal && Date.now()>=grant.body.until) {
      await tx.update(watches).set({due:new Date('9999-12-31')}).where(eq(watches.id,w.id));
      return;
    }
    const query:Challenge={action:'custody',id:w.caseId,challenge:randomUUID(),...(withdrawal?{withdrawal}:{})};
    return {query,grant,w,scope};
  });
  if (!request) return;
  const {query,grant,w,scope}=request;
  let receipt:Receipt|null=null;
  try {
    receipt=verifyReceipt(await send(peer,query),grant,scope,w.slot,query.challenge,Date.now());
  } catch { /* No response or invalid proof immediately degrades coverage. */ }
  await locked(database,async tx=>{
    const link=await ownedLink(tx,lease);
    if (!link || !await canExchange(tx,link)) return;
    const {withdrawal}=await dossier(tx,w.caseId);
    if ((withdrawal ?? undefined)!==query.withdrawal) return;
    const complete=receipt && receipt.body.hashes.length===grant.body.items.length;
    const due=receipt?.body.withdrawn?new Date('9999-12-31'):new Date(Date.now()+(complete?6*HOUR:300_000));
    await tx.update(watches).set({generation:link.generation,checked:new Date(Date.now()),due,
      receipt:receipt?JSON.stringify(receipt):null}).where(eq(watches.id,w.id));
    await progress(tx,w.caseId,true);
    await fence(tx,lease);
  });
}
