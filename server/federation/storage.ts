import { randomUUID } from 'node:crypto';
import { and, desc, eq, isNotNull, sql } from 'drizzle-orm';
import { z } from 'zod';
import type { db } from '../db';
import {
  federationCoverage as coverage, federationLinks as links, federationVault as vault,
  federationWatches as watches, torrents,
} from '../db/schema';
import { creditUploadBonus } from '../utils/bonus';
import { recordApprovedUpload } from '../utils/quests';
import { lockRoleRules, refreshMemberRoles } from '../utils/memberRoles';
import { diskChange, manualCharge, rememberDelay } from './capacity';
import { canExchange, localCanary } from './canary';
import { locked, metadataBytes } from './catalog';
import { catalogCopy, federationDisabled } from './protocol';
import { depositSchema, dossier, identityAt, progress, readDeposit, storageDecision, type ProtectionReport } from './protection';
import { domains, independent, register } from './receipts';
import { illustrate, localImages } from './artwork';
import {
  HOUR, MAX_BYTES, attest, checksum, fingerprint, grantSchema, hash, identity, insist, pack, verifyGrant,
} from './successionProof';

const peer=z.string().regex(/^[0-9a-f]{64}$/);
const id=z.uuid();
const confirm=z.literal(true);
export const protectionSchema=z.discriminatedUnion('action',[
  z.object({action:z.literal('status'),page:z.number().int().min(0).max(100000),focus:id.optional()}).strict(),
  z.object({action:z.literal('recheck'),id}).strict(),
  z.object({action:z.literal('seal'),hash,links:z.tuple([peer,peer]),keepers:z.tuple([identity,identity]),
    groups:domains,days:z.number().int().min(1).max(366),illustrated:z.boolean().optional(),confirm}).strict(),
  z.object({action:z.literal('deposit'),link:peer,pin:identity,packet:depositSchema,confirm}).strict(),
  z.object({action:z.literal('publish'),id,confirm}).strict(),
  z.object({action:z.literal('cancel'),id,confirm}).strict(),
]);
export type ProtectionCommand=z.infer<typeof protectionSchema>;
export interface ProtectionOutcome {
  reports?:ProtectionReport[];
  more?:boolean;
  packets?:unknown[];
  published?:boolean;
}

// A strict hold records an explicit editorial approval. Publication is a second
// transaction and requires both current receipts. No calls to a remote site here.
export async function storage(database:typeof db,secret:string,cmd:ProtectionCommand):Promise<ProtectionOutcome> {
  return locked(database,async tx=>{
    const now=Date.now();
    if (cmd.action==='status') {
      if (cmd.focus) return {reports:[await progress(tx,cmd.focus)],more:false};
      const rows=await tx.select({id:coverage.caseId,created:coverage.created}).from(coverage)
        .groupBy(coverage.caseId,coverage.created).orderBy(desc(coverage.created),coverage.caseId)
        .limit(5).offset(cmd.page*4);
      const reports:ProtectionReport[]=[];
      for (const row of rows.slice(0,4)) reports.push(await progress(tx,row.id));
      return {reports,more:rows.length>4};
    }
    insist(cmd.action==='cancel' || (!federationDisabled() && await localCanary(tx)));
    const site=await identityAt(tx,secret);
    if (cmd.action==='deposit') {
      const {grant,shipment}=cmd.packet;
      verifyGrant(grant,cmd.pin,'storage');
      const g=grant.body;
      insist(g.created<=now && now<g.until);
      const [link]=await tx.select().from(links).where(eq(links.id,cmd.link));
      insist(link?.destination && await canExchange(tx,link));
      const copy=await readDeposit(site,grant,shipment);
      const [prior]=await tx.select().from(vault).where(eq(vault.id,g.id));
      const mandate=JSON.stringify(grant);
      insist(!prior || (!prior.withdrawal && prior.mandate===mandate && prior.custodyLink===link.id));
      const packet=JSON.stringify(shipment);
      await manualCharge(tx,'input',link.id,cmd.packet,copy.bytes);
      await diskChange(tx,Buffer.byteLength(packet)-Buffer.byteLength(prior?.packet ?? ''),true);
      await tx.insert(vault).values({id:g.id,custodyLink:link.id,mandate,packet})
        .onConflictDoUpdate({target:vault.id,set:{packet}});
      return {};
    }
    if (cmd.action==='seal') {
      insist(independent(cmd.groups.map((group,i)=>({...group,linkId:cmd.links[i]!}))));
      const [row]=await tx.select().from(torrents).where(and(eq(torrents.infoHash,cmd.hash),
        eq(torrents.isActive,true),eq(torrents.isApproved,false),isNotNull(torrents.uploaderId),
        sql`${metadataBytes} <= ${MAX_BYTES}`)).for('update');
      insist(row?.torrentData && row.categoryId);
      for (const linkId of cmd.links) {
        const [link]=await tx.select().from(links).where(eq(links.id,linkId));
        insist(link?.exports.includes(row.categoryId) && await canExchange(tx,link));
      }
      const torrent=Buffer.from(catalogCopy(row.torrentData,cmd.hash).torrent);
      insist(torrent.length<=MAX_BYTES);
      const bundle=cmd.illustrated ? await illustrate(torrent,await localImages(tx,row,true)) : null;
      const bytes=bundle?.bytes ?? torrent;
      const kind=bundle ? 'illustrated-v1' : 'private-v1-local-only';
      const previous=row.storageHold ? await dossier(tx,row.storageHold) : null;
      const repeat=previous && !previous.withdrawal && previous.grant.body.until>now;
      if (repeat) {
        insist(previous.scope==='storage' && previous.torrentId===row.id && previous.grant.body.origin===site.publicKey &&
          previous.grant.body.kind===kind && previous.grant.body.items[0]?.digest===checksum(torrent) &&
          previous.grant.body.items[0]?.hash===cmd.hash &&
          (!bundle || fingerprint(previous.grant.body.items[0].artwork)===fingerprint(bundle.artwork)) &&
          previous.grant.body.keepers.every((key,i)=>key===cmd.keepers[i]));
        const pair=await tx.select().from(watches).where(eq(watches.caseId,previous.grant.body.id));
        insist(pair.length===2 && pair.every(w=>cmd.links[w.slot]===w.linkId &&
          cmd.groups[w.slot]?.operator===w.operator && cmd.groups[w.slot]?.zone===w.zone));
      }
      const grant=repeat?previous.grant:grantSchema.parse(attest(site,'storage',{
        kind,id:randomUUID(),origin:site.publicKey,keepers:cmd.keepers,
        created:now,until:now+cmd.days*24*HOUR,waitHours:1,
        items:[{hash:cmd.hash,digest:checksum(torrent),epochs:[randomUUID(),randomUUID()],
          ...(bundle ? {artwork:bundle.artwork} : {})}],
      }));
      verifyGrant(grant,site.publicKey,'storage');
      const id=grant.body.id;
      if (!repeat) {
        await tx.update(torrents).set({storageHold:id}).where(eq(torrents.id,row.id));
        await tx.insert(vault).values({id,torrentId:row.id,mandate:JSON.stringify(grant)});
        await register(tx,grant,cmd.links,cmd.groups);
      }
      const packets=cmd.keepers.map(to=>({grant,shipment:pack(site,storageDecision(grant),to,
        [cmd.hash],[bytes.toString('base64')])}));
      for (const [i,packet] of packets.entries()) await manualCharge(tx,'output',cmd.links[i]!,packet,bytes.length);
      return {packets};
    }

    const {scope,grant,released,withdrawal}=await dossier(tx,cmd.id);
    insist(grant.body.origin===site.publicKey);
    if (cmd.action==='recheck') {
      await tx.update(watches).set({due:new Date(now)}).where(eq(watches.caseId,cmd.id));
      return {};
    }
    insist(scope==='storage' && !withdrawal);
    if (cmd.action==='cancel') {
      const notice=attest(site,'withdrawal',{grant:fingerprint(grant),by:site.publicKey,action:'withdraw' as const});
      await tx.update(coverage).set({validUntil:null}).where(eq(coverage.caseId,cmd.id));
      await tx.update(vault).set({withdrawal:JSON.stringify(notice)}).where(eq(vault.id,cmd.id));
      await tx.update(watches).set({due:new Date(now)}).where(eq(watches.caseId,cmd.id));
      return {};
    }
    insist(!released);
    await lockRoleRules(tx);
    const [row]=await tx.select().from(torrents).where(and(eq(torrents.storageHold,cmd.id),
      eq(torrents.infoHash,grant.body.items[0]!.hash),eq(torrents.isApproved,false))).for('update');
    insist(row && (await progress(tx,cmd.id,false,true)).results[0]?.state==='verified');
    const [approved]=await tx.update(torrents).set({storageHold:null,isApproved:true,approvedAt:new Date(now)})
      .where(eq(torrents.id,row.id)).returning({id:torrents.id});
    insist(approved);
    await creditUploadBonus(tx,row);
    await recordApprovedUpload(tx, row.uploaderId);
    await refreshMemberRoles(tx,[row.uploaderId]);
    await tx.update(vault).set({released:new Date(now)}).where(eq(vault.id,cmd.id));
    return {published:true};
  }).catch(error=>rememberDelay(database,error));
}
