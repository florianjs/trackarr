import { randomUUID } from 'node:crypto';
import { and, eq, gt, lte, sql } from 'drizzle-orm';
import { z } from 'zod';
import { categoryTree, flattenCategories } from '../../shared/utils/categoryTree';
import { participationDays, peerLifetimeSeconds, pilotNotice } from '../../shared/utils/peerConsent';
import type { db } from '../db';
import {
  categories, federationLinks as links, federationOutbox as journal,
  federationPeerChoices as choices, federationPeerScopes as scopes, federationSources as sources, torrents, users,
} from '../db/schema';
import { expired, localCanary } from './canary';
import { locked } from './catalog';
import { federationDisabled, type Partner } from './protocol';

type Database=typeof db;
type Tx=Parameters<Parameters<Database['transaction']>[0]>[0];
type Link=typeof links.$inferSelect;
const linkId=z.string().regex(/^[a-f0-9]{64}$/);
export const scopeCommand=z.discriminatedUnion('action',[
  z.object({action:z.literal('open'),linkId,generation:z.uuid(),categoryId:z.string().min(1).max(128),confirm:z.literal(true)}).strict(),
  z.object({action:z.literal('close'),linkId,scope:z.uuid()}).strict(),
]);
export const choiceCommand=z.discriminatedUnion('action',[
  z.object({action:z.literal('list')}).strict(),
  z.object({action:z.literal('join'),scope:z.uuid(),notice:z.literal(pilotNotice),confirm:z.literal(true)}).strict(),
  z.object({action:z.literal('leave'),choice:z.uuid()}).strict(),
]);

function ready(link:Link,category:string,now:number) {
  return link.state==='active' && link.remoteEpoch && link.canaryUntil && !expired(link,now) &&
    (link.exports.includes(category) || link.destination===category);
}

export async function changePeerScope(database:Database,peers:Partner[],cmd:z.infer<typeof scopeCommand>) {
  return locked(database,async tx=>{
    if (cmd.action==='close') {
      const removed=await tx.delete(scopes).where(and(eq(scopes.linkId,cmd.linkId),eq(scopes.id,cmd.scope))).returning();
      return removed.length===1;
    }
    if (federationDisabled() || !peers.some(p=>p.id===cmd.linkId) || !await localCanary(tx)) return false;
    const [link]=await tx.select().from(links).where(eq(links.id,cmd.linkId)).for('share');
    if (!link || link.generation!==cmd.generation || !ready(link,cmd.categoryId,Date.now())) return false;
    const [category]=await tx.select({id:categories.id}).from(categories).where(eq(categories.id,cmd.categoryId)).for('share');
    if (!category) return false;
    const opened=await tx.insert(scopes).values({id:randomUUID(),linkId:link.id,
      generation:link.generation,categoryId:category.id}).onConflictDoNothing().returning();
    return opened.length===1;
  });
}

async function member(tx:Tx,userId:string) {
  const [user]=await tx.select({banned:users.isBanned,hold:users.ipHold,pending:users.paymentPending})
    .from(users).where(eq(users.id,userId)).for('share');
  return user && !user.banned && !user.hold && !user.pending;
}

export type PeerChoice={scope:string;partner:string;category:string;available:boolean;
  choice:string|null;expires:number|null;occupied:boolean};

export async function peerChoices(database:Database,peers:Partner[],userId:string,cmd:z.infer<typeof choiceCommand>):Promise<PeerChoice[]|null> {
  return locked(database,async tx=>{
    if (!await member(tx,userId)) return null;
    if (cmd.action==='leave') {
      // No live partner or valid canary is required to withdraw a choice.
      await tx.delete(choices).where(and(eq(choices.id,cmd.choice),eq(choices.userId,userId)));
    }
    const now=Date.now();
    const available=!federationDisabled() && !!await localCanary(tx);
    const rows=await tx.select({scope:scopes,link:links}).from(scopes)
      .innerJoin(links,and(eq(scopes.linkId,links.id),eq(scopes.generation,links.generation)))
      .orderBy(scopes.categoryId,scopes.id);
    // Expired choices never authorize a lookup, even before housekeeping.
    const subscriptions=await tx.select().from(choices).where(and(eq(choices.userId,userId),
      eq(choices.notice,pilotNotice),gt(choices.expiresAt,new Date(now))));
    if (!rows.length) return cmd.action==='join'?null:[];
    const names=await tx.select({id:categories.id,name:categories.name,parentId:categories.parentId}).from(categories);
    const paths=new Map(flattenCategories(categoryTree(names)).map(c=>[c.id,c.path]));
    const offers=rows.map(({scope,link})=>{
      const partner=peers.find(p=>p.id===link.id);
      return {id:scope.id,categoryId:scope.categoryId,partner:partner?.host ?? '',
        available:!!(available && partner && paths.has(scope.categoryId) && ready(link,scope.categoryId,now))};
    });
    const occupied=(categoryId:string)=>offers.some(o=>o.categoryId===categoryId && subscriptions.some(s=>s.scopeId===o.id));
    if (cmd.action==='join') {
      const target=offers.find(o=>o.id===cmd.scope);
      if (!target?.available || occupied(target.categoryId)) return null;
      await tx.delete(choices).where(and(eq(choices.userId,userId),eq(choices.scopeId,target.id)));
      const [saved]=await tx.insert(choices).values({id:randomUUID(),scopeId:target.id,userId,notice:cmd.notice,
        acceptedAt:new Date(now),expiresAt:new Date(now+participationDays*86400000)}).returning();
      subscriptions.push(saved!);
    }
    return offers.flatMap(offer=>{
      const active=subscriptions.find(s=>s.scopeId===offer.id);
      if (!offer.available && !active) return [];
      return [{scope:offer.id,partner:offer.partner,category:paths.get(offer.categoryId) ?? '',
        available:offer.available,choice:active?.id ?? null,expires:active?.expiresAt.getTime() ?? null,
        occupied:!active && occupied(offer.categoryId)}];
    });
  });
}

// Dry-run decisions stay inside the operator's test process. They are never
// accepted from HTTP or serialized onto the catalogue channel. The announce
// engine must have accepted the local session before this extra check.
type Request={userId:string;hash:string;role:'seed'|'leech';accepted:boolean};
export type Eligibility={channel:string;hash:string;role:Request['role'];localEpoch:string;remoteEpoch:string;
  checked:number;until:number};
const lifetime=peerLifetimeSeconds*1000;

export async function previewEligibility(database:Database,peer:Partner,request:Request,expectedChoice?:string):Promise<Eligibility|null> {
  if (!request.accepted || federationDisabled() || !/^[a-f0-9]{40}$/.test(request.hash)) return null;
  return locked(database,async tx=>{
    const checked=Date.now();
    const canary=await localCanary(tx);
    if (!canary || !await member(tx,request.userId)) return null;
    const [row]=await tx.select({link:links,expires:choices.expiresAt,category:scopes.categoryId,
      local:sql<boolean>`${torrents.uploaderId} is not null`,torrentId:torrents.id})
      .from(choices).innerJoin(scopes,eq(scopes.id,choices.scopeId))
      .innerJoin(links,and(eq(links.id,scopes.linkId),eq(links.generation,scopes.generation)))
      .innerJoin(torrents,and(eq(torrents.categoryId,scopes.categoryId),eq(torrents.infoHash,request.hash)))
      .where(and(eq(choices.userId,request.userId),eq(choices.notice,pilotNotice),eq(links.id,peer.id),
        expectedChoice===undefined?undefined:eq(choices.id,expectedChoice),
        lte(choices.acceptedAt,new Date(checked)),gt(choices.expiresAt,new Date(checked)),
        eq(torrents.isApproved,true),eq(torrents.isActive,true),sql`octet_length(${torrents.torrentData})>0`));
    if (!row || !ready(row.link,row.category,checked)) return null;
    const [direct]=row.local
      ? await tx.select({hash:journal.infoHash}).from(journal).where(and(eq(journal.linkId,peer.id),
          eq(journal.infoHash,request.hash),eq(journal.offered,true)))
      : await tx.select({hash:sources.infoHash}).from(sources).where(and(eq(sources.linkId,peer.id),
          eq(sources.torrentId,row.torrentId),eq(sources.infoHash,request.hash),eq(sources.available,true)));
    if (!direct) return null;
    const until=Math.min(checked+lifetime,canary.expires,row.link.canaryUntil!.getTime(),row.expires.getTime());
    if (Date.now()>=until) return null;
    return {channel:peer.channel,hash:request.hash,role:request.role,localEpoch:canary.epoch,
      remoteEpoch:row.link.remoteEpoch!,checked,until};
  });
}

// Both endpoints must independently agree about the same direct link,
// generation of each canary, and exact swarm. No extension on retry.
export function compatible(requester:Eligibility|null,candidate:Eligibility|null,now=Date.now()) {
  if (!requester || !candidate) return false;
  const fresh=(s:Eligibility)=>s.checked<=now && now<s.until && s.until<=s.checked+lifetime;
  return fresh(requester) && fresh(candidate) && requester.channel===candidate.channel &&
    requester.hash===candidate.hash && requester.localEpoch===candidate.remoteEpoch &&
    requester.remoteEpoch===candidate.localEpoch && !(requester.role==='seed' && candidate.role==='seed');
}
