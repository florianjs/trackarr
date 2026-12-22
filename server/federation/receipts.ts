import { z } from 'zod';
import type { db } from '../db';
import { federationCoverage as coverage, federationWatches as watches } from '../db/schema';
import { authenticate, fingerprint, hash, HOUR, identity, insist, type Grant } from './successionProof';

export type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];
export const FRESH = 24 * HOUR;
const label = z.string().trim().toLowerCase().regex(/^[a-z0-9][a-z0-9.-]{0,62}$/);
const group = z.object({operator:label,zone:label}).strict();
export const domains = z.tuple([group,group]);
export const receiptSchema = z.object({
  body:z.object({
    challenge:z.uuid(), grant:z.string().regex(/^[a-f0-9]{64}$/), keeper:identity,
    scope:z.enum(['storage','mandate']), checked:z.number().int().positive(),
    hashes:z.array(hash).max(8), withdrawn:z.boolean(),
  }).strict(),
  signature:z.string().regex(/^[a-zA-Z0-9_-]{86}$/),
}).strict();
export type Scope = 'storage'|'mandate';
export type Receipt = z.infer<typeof receiptSchema>;
export type Watch = typeof watches.$inferSelect;

// The signed grant commits to the profile, ordered revisions and both keepers.
// A negative report replaces the preceding success, even before its expiry.
export function verifyReceipt(input:unknown,grant:Grant,scope:Scope,slot:number,challenge:string,now:number) {
  const receipt=receiptSchema.parse(input);
  const r=receipt.body;
  insist(r.keeper===grant.body.keepers[slot] && r.scope===scope && r.challenge===challenge &&
    r.grant===fingerprint(grant) && r.checked>=grant.body.created && r.checked<=now+60_000 &&
    now-r.checked<FRESH && (!r.withdrawn || !r.hashes.length));
  insist(new Set(r.hashes).size===r.hashes.length && r.hashes.every(h=>grant.body.items.some(i=>i.hash===h)));
  authenticate(r.keeper,'receipt',receipt);
  return receipt;
}

export function independent(pair:Pick<Watch,'operator'|'zone'|'linkId'>[]) {
  return pair.length===2 && pair[0]!.linkId!==pair[1]!.linkId &&
    !!pair[0]!.operator && !!pair[1]!.operator && pair[0]!.operator!==pair[1]!.operator &&
    !!pair[0]!.zone && !!pair[1]!.zone && pair[0]!.zone!==pair[1]!.zone;
}

export async function register(tx:Tx,grant:Grant,links:[string,string],groups?:z.infer<typeof domains>) {
  const {id:caseId,created,items}=grant.body;
  await tx.insert(watches).values(links.map((linkId,slot)=>({
    id:caseId+':'+slot,caseId,slot,linkId,due:new Date(created),
    operator:groups?.[slot]?.operator ?? '',zone:groups?.[slot]?.zone ?? '',
  })));
  await tx.insert(coverage).values(items.map(item=>({
    id:caseId+':'+item.hash,caseId,hash:item.hash,revision:fingerprint(item),created:new Date(created),
    mandateUntil:new Date(grant.body.until),diagnosis:groups && groups[0].operator!==groups[1].operator &&
      groups[0].zone!==groups[1].zone?'waiting':'shared',
  })));
}
