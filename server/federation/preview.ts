import { and, asc, eq, gt, inArray, isNotNull, isNull, sql } from 'drizzle-orm';
import { z } from 'zod';
import { MAX_TORRENT_BYTES, UnsafeSourceError } from '../../shared/utils/release/crossSeed';
import type { db } from '../db';
import { federationLinks as links, federationSources as sources, panicState, torrents as t } from '../db/schema';
import { PANIC_LOCK_ID } from '../utils/panic';
import { candidate, localUpload, metadataBytes } from './catalog';
import { catalogCopy, PAGE } from './protocol';

type Database = typeof db;
export const previewSchema = z.object({
  categories: z.array(z.string().min(1).max(128)).min(1).max(256),
  after: z.string().max(128),
  policy: z.object({ id:z.string().regex(/^[0-9a-f]{64}$/), generation:z.uuid() }).strict().optional(),
}).strict();

type Tx = Parameters<Parameters<Database['transaction']>[0]>[0];

// Simulate the periodic reconciliation against the *saved* policy only.
// A count per prefix would miss a simultaneous addition and removal. Compare
// keys first, then return counts without disclosing any hashes to the panel.
async function journalDiff(tx:Tx, request:z.infer<typeof previewSchema>) {
  if (request.after || !request.policy) return null;
  const { id,generation } = request.policy;
  // Never block a suspension or a lease renewal during a large scan.
  const [link] = await tx.select({exports:links.exports}).from(links)
    .where(and(eq(links.id,id),eq(links.generation,generation),eq(links.state,'active')));
  if (!link || link.exports.length !== request.categories.length ||
      !link.exports.every(category=>request.categories.includes(category))) return null;
  await tx.execute(sql`set local statement_timeout = '3s'`);
  const result = await tx.execute(sql`
    with eligible as (
      select info_hash from torrents t where federation_candidate(t)
        and ${JSON.stringify(link.exports)}::jsonb ? t.category_id
    ), published as (
      select info_hash from federation_outbox where link_id=${id} and offered
    )
    select left(coalesce(e.info_hash,p.info_hash), 1) as prefix,
           count(*) filter (where p.info_hash is null)::int as missing,
           count(*) filter (where e.info_hash is null)::int as stale
      from eligible e full join published p using(info_hash)
      where e.info_hash is null or p.info_hash is null group by 1
  `);
  const [current] = await tx.select({id:links.id}).from(links)
    .where(and(eq(links.id,id),eq(links.generation,generation),eq(links.state,'active')));
  if (!current) return null;
  return result.reduce<{missing:number;stale:number}>((totals,row)=>({
    missing:totals.missing+Number(row.missing), stale:totals.stale+Number(row.stale),
  }),{missing:0,stale:0});
}

// One grouped scan for the whole page. No torrent blobs loaded on checkbox changes.
export async function inventory(database: Database) {
  const rows = await database.select({
    category: t.categoryId,
    total: sql<number>`count(*)::int`,
    local: sql<number>`count(*) filter (where ${localUpload})::int`,
    candidates: sql<number>`count(*) filter (where ${candidate})::int`,
    bytes: sql<number>`coalesce(sum(${metadataBytes}) filter (where ${candidate}),0)::float8`,
  }).from(t).where(isNotNull(t.categoryId)).groupBy(t.categoryId);
  return new Map(rows.map(row => [row.category, {
    candidates: row.candidates, bytes: row.bytes,
    excluded: row.total - row.local, incomplete: row.local - row.candidates,
  }]));
}

// Count each active imported listing once on global exit. Leaving keeps copies
// received through a succession, which has its own withdrawal. For single-link
// withdrawal only count listings that have no other available source.
export async function withdrawalImpact(database: Database) {
  const copies = database.select({
    sole: sql<string | null>`case when count(distinct ${sources.linkId}) = 1 then min(${sources.linkId}) end`.as('sole'),
    kept: sql<boolean>`bool_or(${sources.linkId} like 'succession:%')`.as('kept'),
  }).from(sources).innerJoin(t,eq(t.id,sources.torrentId))
    .where(and(eq(sources.available,true),eq(t.isActive,true),isNull(t.uploaderId)))
    .groupBy(sources.torrentId).as('copies');
  const counts = await database.select({ id: copies.sole, count: sql<number>`count(*)::int`,
    leaving: sql<number>`count(*) filter (where not ${copies.kept})::int` })
    .from(copies).groupBy(copies.sole);
  return { all: counts.reduce((n,row) => n + row.leaving,0), byLink: new Map(counts.map(row => [row.id,row.count])) };
}

export function inspectCopy(bytes: Uint8Array, hash: string) {
  try {
    const copy = catalogCopy(bytes, hash);
    return { kind: 'valid' as const, size: copy.torrent.byteLength };
  } catch (error) {
    return { kind: error instanceof UnsafeSourceError ? 'sensitive' as const : 'incompatible' as const, size: 0 };
  }
}

// Lock the selected rows between size and blob reads. Cap each user-initiated page
// by bytes as well as rows. This never updates a policy or calls a partner.
export async function previewPage(database: Database, request: z.infer<typeof previewSchema>) {
  return database.transaction(async tx => {
    await tx.execute(sql`select pg_advisory_xact_lock_shared(${PANIC_LOCK_ID})`);
    const [panic] = await tx.select({ active: panicState.isEncrypted }).from(panicState).limit(1);
    if (panic?.active) return null;
    const drift = await journalDiff(tx,request);
    const rows = await tx.select({ id:t.id, bytes:metadataBytes }).from(t).where(and(
      candidate, inArray(t.categoryId,request.categories), gt(t.id,request.after),
    )).orderBy(asc(t.id)).limit(PAGE + 1).for('share');
    const ids: string[] = [];
    let remaining = MAX_TORRENT_BYTES;
    for (const row of rows) {
      if (row.bytes > remaining || ids.length === PAGE) break;
      remaining -= row.bytes;
      ids.push(row.id);
    }
    const items = ids.length ? await tx.select({ hash:t.infoHash, bytes:t.torrentData, category:t.categoryId })
      .from(t).where(inArray(t.id,ids)) : [];
    const totals = new Map<string,{ category:string; valid:number; sensitive:number; incompatible:number; bytes:number }>();
    for (const item of items) {
      if (!item.bytes || !item.category) continue;
      const result = inspectCopy(item.bytes,item.hash);
      const entry = totals.get(item.category) ??
        { category:item.category,valid:0,sensitive:0,incompatible:0,bytes:0 };
      entry[result.kind]++;
      entry.bytes += result.size;
      totals.set(item.category,entry);
    }
    return { drift, results:[...totals.values()], next: rows.length > ids.length ? ids.at(-1)! : null };
  });
}
