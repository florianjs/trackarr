import { randomUUID } from 'node:crypto';
import { and, eq, inArray, isNotNull, sql } from 'drizzle-orm';
import { z } from 'zod';
import type { db } from '../db';
import {
  federationCoverage as coverage, federationWatches as watches, successionIdentity as keys, successionCases as cases, successionSeats as seats,
  federationLinks as links, federationSources as sources, federationOutbox as journal,
  torrents, categories,
} from '../db/schema';
import { manualCharge, rememberDelay } from './capacity';
import { domains, register } from './receipts';
import { localCanary, canExchange } from './canary';
import { candidate, locked, metadataBytes, sameRelease, stage, withdraw } from './catalog';
import { BASELINE, MAX_PENDING, catalogCopy, federationDisabled } from './protocol';
import {
  HOUR, MAX_BYTES, approvalSchema, attest, checksum, decisionSchema, fingerprint, grantSchema, identity,
  insist, newSiteKey, noticeSchema, openSite, pack, packetSchema, proofs, selection,
  unpack, verifyBoth, verifyDecision, verifyGrant, verifyLead, verifyNotice,
  type Decision, type Grant,
} from './successionProof';

type Database = typeof db;
type Tx = Parameters<Parameters<Database['transaction']>[0]>[0];
type RecordRow = typeof cases.$inferSelect;
const id = z.uuid();
const peer = z.string().regex(/^[a-f0-9]{64}$/);
const pair = z.tuple([identity,identity]);
const confirmation = z.literal(true);
export const successionSchema = z.discriminatedUnion('action',[
  z.object({action:z.literal('identity')}).strict(),
  z.object({action:z.literal('issue'),groups:domains.optional(),keepers:pair,links:z.tuple([peer,peer]),hashes:selection,
    days:z.number().int().min(1).max(366),waitHours:z.number().int().min(1).max(720),confirm:confirmation}).strict(),
  z.object({action:z.literal('hold'),grant:grantSchema,pin:identity,link:peer,confirm:confirmation}).strict(),
  z.object({action:z.literal('inspect'),id}).strict(),
  z.object({action:z.literal('incident'),id,confirm:confirmation}).strict(),
  z.object({action:z.literal('approve'),id,targets:pair,hashes:selection,confirm:confirmation}).strict(),
  z.object({action:z.literal('align'),id,approval:approvalSchema,confirm:confirmation}).strict(),
  z.object({action:z.literal('deliver'),id,approvals:proofs,to:identity,hashes:selection,confirm:confirmation}).strict(),
  z.object({action:z.literal('simulate'),packet:packetSchema,pin:identity}).strict(),
  z.object({action:z.literal('receive'),packet:packetSchema,pin:identity,destination:z.string().min(1).max(128),confirm:confirmation}).strict(),
  z.object({action:z.literal('withdraw'),id,confirm:confirmation}).strict(),
  z.object({action:z.literal('notice'),grant:grantSchema,notice:noticeSchema,pin:identity,confirm:confirmation}).strict(),
]);
export type Command = z.infer<typeof successionSchema>;
type Report = {hash:string; reason:'eligible'|'withdrawn'|'missing'|'conflict'|'expired'|'blocked'|'pending'|'existing'};
export interface Outcome {
  artifact?:unknown;
  publicKey?:string;
  ids?:string[];
  report?:Report[];
  readyAt?:number;
  decision?:Decision;
  invalidated?:boolean;
  accepted?:number;
  bytes?:number;
}
const sourceId = (grant:Grant) => 'succession:'+grant.body.id;
const linkRow = async (tx:Tx,id:string) => (await tx.select().from(links).where(eq(links.id,id)))[0];
const read = async (tx:Tx,id:string) => (await tx.select().from(cases).where(eq(cases.id,id)).for('update'))[0];

// Both places are reserved in one transaction. Other batches of this origin
// cannot silently introduce a third successor, including on an HA replica.
async function reserve(tx:Tx,grant:Grant,decision:Decision,previous:RecordRow|undefined) {
  const origin=grant.body.origin;
  const targets=JSON.stringify(decision.targets);
  await tx.insert(seats).values({origin,targets}).onConflictDoNothing();
  const [reservation]=await tx.select().from(seats).where(eq(seats.origin,origin));
  insist(reservation?.targets===targets && (!previous?.decision || previous.decision===JSON.stringify(decision)));
}

// Two keepers that signed different choices would block each other for good.
// No delivery can exist yet: it needs both signatures on one choice. Refuse
// when this keeper also decided with someone else for the same origin, since
// that other keeper may still hold a matching vote.
async function align(tx:Tx,grant:Grant,decision:Decision,previous:RecordRow) {
  const {origin,keepers}=grant.body;
  const team=[...keepers].sort().join();
  const decided=(await tx.select().from(cases).where(isNotNull(cases.decision)).for('update'))
    .map(row=>({row,body:grantSchema.parse(JSON.parse(row.mandate)).body})).filter(({body})=>body.origin===origin);
  insist(previous.decision && decided.every(({body})=>[...body.keepers].sort().join()===team));
  // Two votes on file mean that a choice was final.
  insist(decided.every(({row})=>!row.evidence || !Array.isArray(JSON.parse(row.evidence))));
  const targets=JSON.stringify(decision.targets);
  const [seat]=await tx.select().from(seats).where(eq(seats.origin,origin));
  insist(seat);
  if (seat.targets!==targets) {
    await tx.update(seats).set({targets}).where(eq(seats.origin,origin));
    const stale=decided.map(({row})=>row.id).filter(key=>key!==previous.id);
    if (stale.length) await tx.update(cases).set({decision:null,evidence:null}).where(inArray(cases.id,stale));
  }
  // Only record the choice to follow. Signing it stays a separate approval.
  await tx.update(cases).set({decision:JSON.stringify(decision),evidence:null}).where(eq(cases.id,previous.id));
}

export async function custody(tx:Tx, grant:Grant, link:string, key:string) {
  const slot=grant.body.keepers.indexOf(key);
  insist(slot>=0);
  const items=grant.body.items;
  const rows=await tx.select({
    hash:sources.infoHash,epoch:sources.offerEpoch,available:sources.available,id:torrents.id,
    active:torrents.isActive,approved:torrents.isApproved,
    bytes:sql<Buffer|null>`case when ${metadataBytes} <= ${MAX_BYTES} then ${torrents.torrentData} end`,
  }).from(sources).innerJoin(torrents,and(eq(torrents.id,sources.torrentId),eq(torrents.infoHash,sources.infoHash)))
    .where(and(eq(sources.linkId,link),inArray(sources.infoHash,items.map(i=>i.hash)))).for('share');
  const copies=new Map<string,Buffer>();
  const report:Report[]=items.map(item=>{
    const hash=item.hash;
    const row=rows.find(r=>r.hash===hash);
    if (!row) return {hash,reason:'missing'};
    if (!row.available || !row.active) return {hash,reason:'withdrawn'};
    if (!row.approved) return {hash,reason:'pending'};
    if (!row.bytes || row.epoch!==item.epochs[slot]) return {hash,reason:'conflict'};
    try {
      const bytes=Buffer.from(catalogCopy(row.bytes,hash).torrent);
      if (checksum(bytes)!==item.digest) return {hash,reason:'conflict'};
      copies.set(hash,bytes);
      return {hash,reason:'eligible'};
    } catch { return {hash,reason:'conflict'}; }
  });
  return {report,copies};
}

async function issueItems(tx:Tx,cmd:Extract<Command,{action:'issue'}>) {
  insist(cmd.links[0]!==cmd.links[1] && cmd.days*24>cmd.waitHours);
  const items:{hash:string;digest:string;epochs:[string,string]}[]=[];
  for (const hash of cmd.hashes) {
    const [row]=await tx.select({bytes:torrents.torrentData,category:torrents.categoryId})
      .from(torrents).where(and(candidate,eq(torrents.infoHash,hash),sql`${metadataBytes} <= ${MAX_BYTES}`)).for('share');
    insist(row?.bytes && row.category);
    const epochs:string[]=[];
    for (const id of cmd.links) {
      const link=await linkRow(tx,id);
      insist(link && link.exports.includes(row.category) && await canExchange(tx,link));
      const [entry]=await tx.select().from(journal).where(and(eq(journal.linkId,id),eq(journal.infoHash,hash))).for('share');
      insist(entry?.offered && entry.epoch!==BASELINE);
      epochs.push(entry.epoch);
    }
    items.push({hash,digest:checksum(catalogCopy(row.bytes,hash).torrent),epochs:[epochs[0]!,epochs[1]!]});
  }
  return items;
}

// This is an administrative, manual exchange. No outbound network calls,
// credentials, accounts or peer addresses are part of the transfer.
export async function succession(database:Database, secret:string, cmd:Command):Promise<Outcome> {
  const closing=cmd.action==='withdraw' || cmd.action==='notice';
  insist(closing || !federationDisabled());
  return locked(database,async tx=>{
    const now=Date.now();
    const canary=await localCanary(tx);
    insist(closing || canary);
    let [row]=await tx.select().from(keys).where(eq(keys.id,1));
    if (cmd.action==='identity' && !row) {
      [row]=await tx.insert(keys).values({id:1,...newSiteKey(secret)}).returning();
    }
    insist(row);
    const site=openSite(row,secret);
    const self=site.publicKey;
    if (cmd.action==='identity') {
      const entries=await tx.select({id:cases.id}).from(cases).orderBy(cases.id).limit(100);
      return {publicKey:self,ids:entries.map(e=>e.id)};
    }
    if (cmd.action==='issue') {
      const items=await issueItems(tx,cmd);
      const grant=grantSchema.parse(attest(site,'mandate',{
        kind:'private-v1-local-only',id:randomUUID(),origin:self,keepers:cmd.keepers,
        created:now,until:now+cmd.days*24*HOUR,waitHours:cmd.waitHours,items,
      }));
      verifyGrant(grant,self);
      await tx.insert(cases).values({id:grant.body.id,mandate:JSON.stringify(grant)});
      await register(tx,grant,cmd.links,cmd.groups);
      return {artifact:grant};
    }
    const incoming='packet' in cmd ? cmd.packet.grant : 'grant' in cmd ? cmd.grant : null;
    const caseId='id' in cmd ? cmd.id : incoming!.body.id;
    const previous=await read(tx,caseId);
    const grant=incoming ?? grantSchema.parse(JSON.parse(previous?.mandate ?? 'null'));
    verifyGrant(grant,'pin' in cmd ? cmd.pin : grant.body.origin);
    const g=grant.body;
    const mandate=JSON.stringify(grant);
    insist(!previous || previous.mandate===mandate);
    if (cmd.action==='notice' || cmd.action==='withdraw') {
      const notice=cmd.action==='notice' ? cmd.notice :
        noticeSchema.parse(attest(site,'withdrawal',{grant:fingerprint(grant),by:self,action:'withdraw'}));
      verifyNotice(grant,notice);
      await tx.insert(cases).values({id:caseId,mandate,withdrawal:JSON.stringify(notice)})
        .onConflictDoUpdate({target:cases.id,set:{withdrawal:JSON.stringify(notice)}});
      await tx.update(coverage).set({validUntil:null}).where(eq(coverage.caseId,caseId));
      await tx.update(watches).set({due:new Date(now)}).where(eq(watches.caseId,caseId));
      return {artifact:{grant,notice},invalidated:await withdraw(tx,[sourceId(grant)])};
    }
    if (cmd.action==='inspect') {
      insist(previous);
      const refused=previous.withdrawal || now>=g.until;
      const report:Report[] = refused ? g.items.map(i=>({hash:i.hash,reason:previous.withdrawal?'withdrawn':'expired'}))
        : previous.custodyLink ? (await custody(tx,grant,previous.custodyLink,self)).report : [];
      return {report,artifact:grant,readyAt:previous.incidentAt ? previous.incidentAt.getTime()+g.waitHours*HOUR : undefined};
    }
    insist(now>=g.created && now<g.until && !previous?.withdrawal);
    if (cmd.action==='hold') {
      const link=await linkRow(tx,cmd.link);
      insist(link && await canExchange(tx,link) && (!previous || previous.custodyLink===link.id));
      const {report}=await custody(tx,grant,link.id,self);
      if (!previous && report.some(r=>r.reason==='eligible')) {
        await tx.insert(cases).values({id:caseId,mandate,custodyLink:link.id});
      }
      return {report};
    }
    if (cmd.action==='receive' || cmd.action==='simulate') {
      const {decision,objects}=unpack(site,cmd.packet,cmd.pin,now);
      const size=objects.reduce((n,item)=>n+item.bytes.length,0);
      insist(size<=MAX_BYTES);
      const copies=objects.map(({bytes,hash})=>{
        const item=g.items.find(i=>i.hash===hash);
        insist(item && checksum(bytes)===item.digest);
        const copy=catalogCopy(bytes,hash);
        insist(Buffer.from(copy.torrent).equals(bytes));
        return copy;
      });
      const report:Report[]=[];
      const hashes=copies.map(c=>c.hash);
      const local=await tx.select({hash:torrents.infoHash,id:torrents.id,owner:torrents.uploaderId,
        bytes:sql<Buffer|null>`case when ${metadataBytes} <= ${MAX_BYTES} then ${torrents.torrentData} end`,
      }).from(torrents).where(inArray(torrents.infoHash,hashes)).for('share');
      const history=await tx.select().from(sources).where(inArray(sources.infoHash,hashes));
      const planned=copies.map((copy):Report=>{
        const hash=copy.hash;
        const row=local.find(r=>r.hash===hash);
        const prior=history.filter(r=>r.infoHash===hash);
        if (prior.some(r=>r.torrentId!==row?.id || (r.linkId===sourceId(grant) && !r.available)) ||
            (row && !row.owner && !prior.length)) return {hash,reason:'blocked'};
        if (row && !sameRelease(row.bytes,copy)) return {hash,reason:'conflict'};
        return {hash,reason:row?'existing':'eligible'};
      });
      const [pairing]=await tx.select().from(seats).where(eq(seats.origin,g.origin));
      insist(!pairing || pairing.targets===JSON.stringify(decision.targets));
      insist(!previous?.decision || previous.decision===JSON.stringify(decision));
      if (cmd.action==='simulate') return {report:planned,bytes:size};
      const pending=await tx.select({id:torrents.id}).from(sources).innerJoin(torrents,eq(sources.torrentId,torrents.id))
        .where(and(sql`${sources.linkId} like 'succession:%'`,eq(torrents.isApproved,false),eq(torrents.isActive,true)))
        .limit(MAX_PENDING);
      insist(pending.length+planned.filter(r=>r.reason==='eligible').length<=MAX_PENDING);
      const [target]=await tx.select({id:categories.id}).from(categories).where(eq(categories.id,cmd.destination));
      insist(target);
      await reserve(tx,grant,decision,previous);
      await manualCharge(tx,'input',fingerprint(cmd.packet.shipment.body.by),cmd.packet,size);
      const evidence=JSON.stringify(cmd.packet.approvals);
      await tx.insert(cases).values({id:caseId,mandate,decision:JSON.stringify(decision),evidence})
        .onConflictDoUpdate({target:cases.id,set:{evidence}});
      let accepted=0;
      for (const copy of copies) {
        const check=planned.find(r=>r.hash===copy.hash)!;
        if (check.reason==='blocked' || check.reason==='conflict' ||
            history.some(r=>r.linkId===sourceId(grant) && r.infoHash===copy.hash)) {
          report.push(check);
          continue;
        }
        const ok=await stage(tx,{id:sourceId(grant),destination:target.id},copy,caseId);
        if (ok) accepted++;
        report.push({hash:copy.hash,reason:ok?'eligible':'blocked'});
      }
      return {accepted,report,bytes:size};
    }
    insist(previous?.custodyLink && g.keepers.includes(self));
    const link=await linkRow(tx,previous.custodyLink);
    // Loss of connectivity alone confers no rights. Both operators must
    // record permanent closure separately and wait the origin's cooling period.
    insist(link?.state==='quarantined');
    if (cmd.action==='incident') {
      const incidentAt=previous.incidentAt ?? new Date(now);
      await tx.update(cases).set({incidentAt}).where(eq(cases.id,caseId));
      return {readyAt:incidentAt.getTime()+g.waitHours*HOUR};
    }
    insist(previous.incidentAt && canary);
    const incident=previous.incidentAt.getTime();
    insist(incident>=g.created && now>=incident+g.waitHours*HOUR);
    const {report,copies}=await custody(tx,grant,link.id,self);
    if (cmd.action==='align') {
      const decision=verifyLead(grant,cmd.approval,self,now);
      insist(decision.hashes.every(hash=>copies.has(hash)));
      await align(tx,grant,decision,previous);
      return {report,decision};
    }
    if (cmd.action==='approve') {
      const decision=decisionSchema.parse({grant:fingerprint(grant),targets:cmd.targets,hashes:cmd.hashes});
      verifyDecision(grant,decision);
      insist(decision.hashes.every(hash=>copies.has(hash)));
      await reserve(tx,grant,decision,previous);
      const proof=attest(site,'approval',{decision,keeper:self,incident,issued:now,until:Math.min(canary.expires,g.until,now+HOUR)});
      await tx.update(cases).set({decision:JSON.stringify(decision),evidence:JSON.stringify(proof)}).where(eq(cases.id,caseId));
      return {artifact:proof,report};
    }
    const decision=verifyBoth(grant,cmd.approvals,now);
    insist(previous.decision===JSON.stringify(decision) && decision.hashes.every(hash=>copies.has(hash)));
    insist(cmd.hashes.every(hash=>decision.hashes.includes(hash)));
    const data=cmd.hashes.map(hash=>copies.get(hash)!);
    insist(data.reduce((n,b)=>n+b.length,0)<=MAX_BYTES);
    const shipment=pack(site,decision,cmd.to,cmd.hashes,data.map(bytes=>bytes.toString('base64')));
    const artifact=packetSchema.parse({grant,approvals:cmd.approvals,shipment});
    await manualCharge(tx,'output',fingerprint(cmd.to),artifact,data.reduce((n,b)=>n+b.length,0));
    return {artifact};
  }).catch(error=>rememberDelay(database,error));
}
