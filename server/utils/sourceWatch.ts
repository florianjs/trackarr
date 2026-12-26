import { and, asc, desc, eq, gt, inArray, isNotNull, isNull, lte, sql } from 'drizzle-orm';
import { z } from 'zod';
import type { db } from '../db';
import { settings, sourceWatch as w, torrents as t, panicState } from '../db/schema';
import { classify, HOUR, observe, watchSorts, type WatchPage } from '../../shared/utils/sourceWatch';
import { PANIC_LOCK_ID } from './panic';
import { readPreservation } from './preservation';
import { invalidateTrackerTorrentCache } from '../tracker/client';

type Database = typeof db;
type Tx = Parameters<Parameters<Database['transaction']>[0]>[0];
export const watchKey = 'source_watch';
const pulseTTL = 150_000;
const batch = 256;
const stateSchema = z.object({
  epoch: z.number(), boot: z.number(), pulse: z.number(),
  hour: z.number(), cursor: z.string().nullable(),
  wrapAt: z.string().nullable().default(null),
});
type State = z.infer<typeof stateSchema>;
const empty = (epoch: number): State => ({ epoch, boot:0, pulse:0, hour:-1, cursor:'', wrapAt:null });
const fresh = (state: State, now: number) => state.pulse > 0 && now >= state.pulse && now - state.pulse <= pulseTTL;
const visible = and(eq(t.isApproved,true), eq(t.isActive,true), isNull(t.storageHold), isNotNull(t.torrentData));

// A catalogue import is not a seeder. Suppress readings when the only
// upstream records are stale, suspended or no longer authorise this listing.
function synchronized(now: number) {
  const cutoff = new Date(now - 5 * 60_000).toISOString();
  return sql<boolean>`(${t.uploaderId} is not null or exists (
    select 1 from federation_sources s join federation_links l on l.id=s.link_id
    where s.torrent_id=${t.id} and s.info_hash=${t.infoHash} and s.available
      and l.state='active' and l.remote_epoch is not null and l.failure_count=0
      and l.canary_until > ${new Date(now).toISOString()}::timestamp
      and l.synced_at >= ${cutoff}::timestamp))`;
}

async function stateOf(tx: Tx, write: boolean) {
  await tx.execute(sql`set local statement_timeout = '4s'`);
  await tx.execute(sql`select pg_advisory_xact_lock_shared(${PANIC_LOCK_ID})`);
  if (write) await tx.execute(sql`select pg_advisory_xact_lock(7202626)`);
  const [panic] = await tx.select({locked:panicState.isEncrypted}).from(panicState).limit(1);
  const [hold] = await tx.select({key:settings.key}).from(settings).where(eq(settings.key,'federation_restore_hold'));
  if (panic?.locked || hold) return null;
  const [row] = await tx.select().from(settings).where(eq(settings.key,watchKey));
  return row ? stateSchema.parse(JSON.parse(row.value)) : empty(0);
}
async function save(tx: Tx, state: State) {
  const value = JSON.stringify(state);
  await tx.insert(settings).values({key:watchKey, value})
    .onConflictDoUpdate({target:settings.key,set:{value,updatedAt:new Date()}});
}

export interface WatchFeed {
  // undefined means another application replica owns this tick.
  status(): Promise<{published:boolean; uptimeSeconds:number; updatedAt:number} | null | undefined>;
  counts(hashes:string[]): Promise<{ seeders:number; completed:number }[]>;
}

// A short bounded pass. No request to a remote site and no query per member.
// The cursor and readings commit together, including on replicated deployments.
export async function collectSources(database:Database, feed:WatchFeed, now = Date.now()) {
  const [enabled] = await database.select({key:settings.key}).from(settings).where(eq(settings.key,watchKey));
  if (!enabled) return;
  const status = await feed.status();
  if (status === undefined) return;
  const boot = now - (status?.uptimeSeconds ?? 0) * 1000;
  const valid = status?.published && status.updatedAt >= boot - 2000 &&
    status.updatedAt <= now + 2000 && now - status.updatedAt <= pulseTTL;
  // Torrents whose reseed call the collector clears this scan: evict their
  // tracker cache row after each transaction commits.
  const clearedCalls = new Set<string>();
  for (let pass = 0; pass < 8; pass++) {
    const more = await database.transaction(async tx => {
      let state = await stateOf(tx,true);
      if (!state?.epoch || state.pulse > now) return false;
      if (!valid) {
        if (state.pulse) await save(tx,empty(now));
        return false;
      }
      if (!fresh(state,now) || Math.abs(boot - state.boot) > 5000) state = empty(now);
      state.boot = boot;
      state.pulse = now;
      const hour = Math.floor(now/HOUR);
      if (state.hour !== hour) {
        // Continue an unfinished scan, then cover the prefix once this hour.
        // Restarting at the first hash every hour would starve the tail.
        state.hour = hour;
        state.wrapAt = state.cursor || null;
        state.cursor ??= '';
      }
      if (state.cursor === null) { await save(tx,state); return false; }
      const wrapped = state.wrapAt !== null && state.cursor < state.wrapAt;
      const rows = await tx.select({id:t.id, hash:t.infoHash}).from(t)
        .where(and(visible,synchronized(now),gt(t.infoHash,state.cursor),
          wrapped && state.wrapAt ? lte(t.infoHash,state.wrapAt) : undefined))
        .orderBy(t.infoHash).limit(batch);
      if (rows.length) {
        const readings = await feed.counts(rows.map(r => r.hash));
        if (readings.length !== rows.length) throw new Error('Incomplete source readings');
        // A withdrawal deletes the series and its call. Lock the listings that
        // are still visible before reading it, or this write would bring it
        // back. Skip a listing being edited: never wait for a moderator.
        const kept = new Set((await tx.select({hash:t.infoHash}).from(t)
          .where(and(visible,inArray(t.id,rows.map(r => r.id)))).for('share',{skipLocked:true})).map(r => r.hash));
        const saved = new Map((await tx.select().from(w)
          .where(inArray(w.torrentId,rows.map(r => r.id)))).map(r => [r.torrentId,r]));
        const changes = rows.flatMap(({id,hash}, i) => {
          const {seeders,completed} = readings[i]!;
          if (![seeders,completed].every(n => Number.isSafeInteger(n) && n >= 0)) throw new Error('Invalid source counters');
          const previous = saved.get(id);
          const entry = kept.has(hash) ? [{torrentId:id,...observe(saved.get(id),now,state.epoch,seeders,completed)}] : [];
          const newCall = entry[0]?.callUntil ?? null;
          const previousCall = previous?.callUntil ?? null;
          // A reseed call that just ended: the tracker caches call_until for up
          // to 30 s, so evict it once this transaction commits.
          if (previousCall && previousCall > now && !newCall) clearedCalls.add(hash);
          return entry;
        });
        if (changes.length) await tx.insert(w).values(changes).onConflictDoUpdate({target:w.torrentId,set:{
          measured:sql`excluded.measured`,history:sql`excluded.history`,alert:sql`excluded.alert`,
          lastSeen:sql`excluded.last_seen`,completed:sql`excluded.completed`,
          lastCompletion:sql`excluded.last_completion`,callUntil:sql`excluded.call_until`,
        }});
      }
      if (rows.length === batch) state.cursor = rows.at(-1)!.hash;
      else if (state.wrapAt && !wrapped) state.cursor = '';
      else state.cursor = null;
      if (wrapped && state.cursor === state.wrapAt) state.cursor = null;
      await save(tx,state);
      return state.cursor !== null;
    });
    // Publish cache eviction for cleared reseed calls after the transaction
    // commits, as changeWatch does.
    for (const hash of clearedCalls) invalidateTrackerTorrentCache(hash);
    clearedCalls.clear();
    if (!more) break;
  }
}

export const watchCommand = z.discriminatedUnion('action',[
  z.object({action:z.literal('list'), sort:z.enum(watchSorts), page:z.number().int().min(1).max(100000),
    search:z.string().trim().max(120), alerts:z.boolean()}).strict(),
  z.object({action:z.literal('toggle'), enable:z.boolean()}).strict(),
  z.object({action:z.literal('call'), hash:z.string().regex(/^[a-f0-9]{40}$/), enable:z.boolean()}).strict(),
]);
type Command = z.infer<typeof watchCommand>;
const recent = (state: State, now:number) => sql<boolean>`coalesce(
  ${fresh(state,now)} and ${w.measured} between ${Math.max(state.epoch,now - HOUR - pulseTTL)} and ${now}
  and ${synchronized(now)}, false)`;

export async function changeWatch(database:Database, cmd:Exclude<Command,{action:'list'}>, now = Date.now()) {
  const result = await database.transaction(async tx => {
    const state = await stateOf(tx,true);
    if (!state) return { ok: false, changedHash: null as string | null };
    if (cmd.action === 'toggle') {
      if (cmd.enable && !state.epoch) await save(tx,empty(now));
      if (!cmd.enable) await tx.delete(settings).where(eq(settings.key,watchKey));
      return { ok: true, changedHash: null };
    }
    const [row] = await tx.select({id:t.id, hash:t.infoHash, until:w.callUntil}).from(t).innerJoin(w,eq(w.torrentId,t.id))
      .where(and(eq(t.infoHash,cmd.hash),visible,cmd.enable ? and(recent(state,now),eq(w.alert,true)) : undefined));
    if (!row) return { ok: false, changedHash: null };
    if (cmd.enable && row.until && row.until > now) return { ok: true, changedHash: null };
    await tx.update(w).set({callUntil:cmd.enable ? now + 24*HOUR : null}).where(eq(w.torrentId,row.id));
    return { ok: true, changedHash: row.hash };
  });
  if (result.changedHash) invalidateTrackerTorrentCache(result.changedHash);
  return result.ok;
}

export async function watchPage(database:Database, cmd:Extract<Command,{action:'list'}>, now = Date.now()):Promise<WatchPage|null> {
  const preservation=await readPreservation(now);
  return database.transaction(async tx => {
    const state = await stateOf(tx,false);
    if (!state) return null;
    const valid = recent(state,now);
    const alert = sql<boolean>`(${valid} and ${w.alert})`;
    const priority = sql`case when ${alert} and right(${w.history},1)='0' then 0
      when ${alert} then 1 when ${valid} then 2 else 3 end`;
    // A metadata receipt never counts. Bind proofs to the actual listing
    // before sorting and pagination, including the import's current clearance.
    const proof=sql`(${JSON.stringify(preservation?.entries ?? {})}::jsonb -> ${t.infoHash})`;
    const match=sql`((${proof}->>'size')::bigint=${t.size} and ${synchronized(now)})`;
    const copies = preservation ? sql<number>`case when ${match} then (${proof}->>'count')::int else 0 end` : sql<number>`0::int`;
    const sort = cmd.sort === 'size' ? desc(t.size) : cmd.sort === 'lastSeen'
      ? sql`${w.lastSeen} asc nulls first` : cmd.sort === 'copies' ? asc(copies) : priority;
    const rows = await tx.select({hash:t.infoHash,name:t.name,size:t.size,valid,alert,copies,
      measured:w.measured, history:w.history, lastSeen:w.lastSeen, lastCompletion:w.lastCompletion, until:w.callUntil})
      .from(t).leftJoin(w,eq(w.torrentId,t.id)).where(and(visible,cmd.alerts ? alert : undefined,
        cmd.search ? sql`(strpos(lower(${t.name}),lower(${cmd.search}))>0 or strpos(${t.infoHash},lower(${cmd.search}))=1)` : undefined))
      .orderBy(sort,t.infoHash).offset((cmd.page-1)*25).limit(26);
    return {enabled:!!state.epoch,fresh:fresh(state,now),more:rows.length>25,volumes:preservation?.volumes,
      rows:rows.slice(0,25).map(({valid,until,history,...row}) => ({
        ...row, history:history ?? '.'.repeat(24),calling:!!(row.alert && until && until>now),
        verifiedAt:row.copies ? preservation?.entries[row.hash]?.checked ?? null : null,
        signal:classify(valid && history ? Number(history.at(-1)) : null,0,row.copies),
      }))};
  });
}

export async function memberCalls(database: Database, now = Date.now()) {
  const rows = await rescueCalls(database, null, now);
  return rows.map(({ name, hash }) => ({ name, hash }));
}

export async function rescueCalls(database: Database, viewer: string | null, now = Date.now()) {
  // Most sites have no current requests. Avoid locking or loading settings
  // for every catalogue visit in that case.
  const [pending] = await database.select({id:w.torrentId}).from(w).where(gt(w.callUntil,now)).limit(1);
  if (!pending) return [];
  return database.transaction(async tx => {
    const state = await stateOf(tx,false);
    if (!state || !fresh(state,now)) return [];
    const mine = sql<boolean>`coalesce(${t.uploaderId} = ${viewer}, false)`;
    return tx.select({ name: t.name, hash: t.infoHash, size: t.size, mine }).from(w).innerJoin(t,eq(t.id,w.torrentId))
      .where(and(visible,recent(state,now),eq(w.alert,true),gt(w.callUntil,now)))
      .orderBy(desc(mine),desc(w.callUntil),t.id).limit(20);
  });
}
