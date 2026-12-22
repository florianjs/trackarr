import { randomUUID } from 'node:crypto';
import { and, eq, sql } from 'drizzle-orm';
import type { db } from '../db';
import { federationLinks as links } from '../db/schema';
import { INTERVAL } from './protocol';

type Database = typeof db;
type Tx = Parameters<Parameters<Database['transaction']>[0]>[0];
type Link = typeof links.$inferSelect;
export type Lease = Pick<Link,'id'|'generation'|'destination'|'cursor'|'auditCursor'|'inventoryPage'|'failureCount'|'retryAt'|'appliedPages'>
  & { leaseToken:string; catalogueDue:boolean };
export const recovered = { failedAt:null, failureKind:null, failureCount:0, retryAt:null };
export const resetWorker = { ...recovered, inventoryPage:null, leaseToken:null, leaseUntil:null, nextCheckAt:null };

// The three HTTPS requests can consume 36 seconds. Leave time for local
// processing, but allow another worker to take over before canary expiry.
export const LEASE_MS = 45_000;
const now = sql`timezone('UTC', clock_timestamp())`;
const after = (ms: number) => sql`${now} + ${ms}::int * interval '1 millisecond'`;

export async function acquire(database: Database, target: Pick<Link,'id'|'generation'>): Promise<Lease | null> {
  const token = randomUUID();
  const [row] = await database.update(links).set({
    leaseToken:token, leaseUntil:after(LEASE_MS), nextCheckAt:after(INTERVAL - 1000),
  }).where(and(
    eq(links.id,target.id), eq(links.state,'active'), eq(links.generation,target.generation),
    sql`(${links.leaseUntil} is null or ${links.leaseUntil} <= ${now})`,
    sql`(${links.nextCheckAt} is null or ${links.nextCheckAt} <= ${now})`,
  )).returning({
    id:links.id, generation:links.generation, destination:links.destination, cursor:links.cursor,
    auditCursor:links.auditCursor, failureCount:links.failureCount, retryAt:links.retryAt,
    appliedPages:links.appliedPages, inventoryPage:links.inventoryPage,
    catalogueDue:sql<boolean>`(${links.retryAt} is null or ${links.retryAt} <= ${now})`,
  });
  if (!row) return null;
  // Only delay catalogue transfers. Continue to verify both canaries on every turn.
  return { ...row, leaseToken:token };
}

function owns(lease: Lease) {
  return and(eq(links.id,lease.id), eq(links.state,'active'), eq(links.generation,lease.generation),
    eq(links.leaseToken,lease.leaseToken), sql`${links.leaseUntil} > ${now}`);
}

export async function ownedLink(tx: Tx, lease: Lease) {
  const [row] = await tx.select().from(links).where(owns(lease)).for('update');
  return row;
}

export class LeaseExpired extends Error {}

// The transaction may have waited for a torrent lock. Recheck the database
// clock at the end so a timeout rolls back the entire set of staged rows.
export async function fence(tx: Tx, lease: Lease) {
  const [row] = await tx.select({id:links.id}).from(links).where(owns(lease));
  if (!row) throw new LeaseExpired();
}

export class Overloaded extends Error {
  constructor(readonly retryAfter?: string) { super('Partner busy'); }
}


export function retryDelay(failures: number, header?: string, random = Math.random()) {
  const limit = 300_000;
  const ceiling = Math.min(limit, INTERVAL * 2 ** Math.min(failures, 4));
  const advised = header && /^\d+$/.test(header) ? Number(header) * 1000 : 0;
  return Math.min(limit, Math.max(advised, Math.round(ceiling * (0.5 + random * 0.5))));
}

export type Failure = 'canary' | 'overload' | 'invalid' | 'transfer';

export async function release(database: Database, lease: Lease, failure?: Failure, retryAfter?: string) {
  const delay = retryDelay(lease.failureCount,retryAfter);
  const error = failure ? {
    failedAt: sql`coalesce(${links.failedAt}, ${now})`, failureKind: failure,
    failureCount: Math.min(lease.failureCount+1, 16),
    retryAt: failure === 'canary' ? lease.retryAt : after(delay),
  } : {};
  await database.update(links).set({ ...error, leaseToken:null, leaseUntil:null }).where(owns(lease));
}
