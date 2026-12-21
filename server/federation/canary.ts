import { randomUUID } from 'node:crypto';
import { and, eq, sql } from 'drizzle-orm';
import { z } from 'zod';
import { CANARY_SETTING, canaryExpiresAt, canaryStatus, parseCanary } from '../../shared/utils/canary';
import type { db } from '../db';
import { federationLinks as links, settings } from '../db/schema';
import { resetWorker } from './lease';
import { INTERVAL } from './protocol';

type Reader = Pick<typeof db, 'select'>;
type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];
type Link = typeof links.$inferSelect;
const status = z.object({ epoch: z.string().min(1).max(64), expires: z.number().int().positive() }).strict();
export type Clearance = { remoteEpoch: string; canaryUntil: Date };

// A timely renewal preserves continuity. A gap (even shorter than a poll)
// changes the epoch. Existing deployments use their publication date as seed.
export async function localCanary(database: Reader) {
  const [row] = await database.select({ value: settings.value }).from(settings).where(eq(settings.key, CANARY_SETTING));
  const canary = parseCanary(row?.value);
  if (!row || !canary || canaryStatus(canary) !== 'valid') return null;
  const { epoch } = JSON.parse(row.value) as { epoch?: unknown };
  return { epoch: typeof epoch === 'string' ? epoch : canary.publishedAt, expires: canaryExpiresAt(canary).getTime() };
}

export function clearance(value: unknown, now = Date.now()): Clearance | null {
  const parsed = status.safeParse(value);
  if (!parsed.success || parsed.data.expires <= now) return null;
  return { remoteEpoch: parsed.data.epoch, canaryUntil: new Date(Math.min(parsed.data.expires, now + 3 * INTERVAL)) };
}

export function expired(link: Pick<Link, 'canaryUntil'>, now = Date.now()) {
  return !!link.canaryUntil && link.canaryUntil.getTime() <= now;
}

// Called inside the federation lock or the exclusive panic lock. Never
// change a revoked link or withdraw a previously accepted local copy.
export async function quarantine(tx: Tx, id?: string) {
  await tx.update(links).set({
    state: 'quarantined', generation: sql`gen_random_uuid()::text`,
    remoteEpoch: null, canaryUntil: null, ...resetWorker,
  }).where(and(eq(links.state, 'active'), id ? eq(links.id, id) : undefined));
}

export async function publicationEpoch(tx: Tx) {
  const previous = await localCanary(tx);
  if (previous) return previous.epoch;
  await quarantine(tx);
  return randomUUID();
}

export async function canExchange(tx: Tx, link: Link) {
  if (link.state !== 'active') return false;
  if (!await localCanary(tx)) {
    await quarantine(tx);
    return false;
  }
  if (expired(link)) {
    await quarantine(tx, link.id);
    return false;
  }
  return !!link.remoteEpoch && !!link.canaryUntil;
}
