import { eq, inArray, sql } from 'drizzle-orm';
import { z } from 'zod';
import { monitorPageSize, reasons } from '../../shared/utils/federationMonitor';
import type { db } from '../db';
import {
  federationCoverage as coverage, federationLinks as links, federationWatches as watches, panicState,
} from '../db/schema';
import { PANIC_LOCK_ID } from '../utils/panic';
import { expired, localCanary } from './canary';
import { locked } from './catalog';
import { dossier } from './protection';
import { FRESH, independent } from './receipts';
import { federationDisabled } from './protocol';
import { hash, MAX_BYTES } from './successionProof';

const position=z.object({hash,id:z.union([z.uuid(),z.literal('')])}).strict();
const rowSchema=position.extend({
  state:z.enum(reasons),name:z.string().nullable(),scope:z.enum(['mandate','storage','none']),
  illustrated:z.boolean(),visible:z.boolean(),copies:z.number().int().min(0).max(2),confirmed:z.number().nullable(),
});
export const monitorSchema=z.discriminatedUnion('action',[
  z.object({action:z.literal('list'),after:position.nullable(),search:z.string().trim().max(120),
    filter:z.enum(['all','attention',...reasons])}).strict(),
  z.object({action:z.literal('recheck'),ids:z.array(z.uuid()).min(1).max(monitorPageSize)
    .refine(ids=>new Set(ids).size===ids.length)}).strict(),
]);
type Command=z.infer<typeof monitorSchema>;
type Database=typeof db;
export type MonitorPage={rows:z.infer<typeof rowSchema>[];next:z.infer<typeof position>|null;
  attention:number;verified:number;total:number};

// Filter the entire catalogue in PostgreSQL. Only the local title, public
// identifiers and diagnostic fields leave the query. A status is historical,
// never an authorization to publish or to hand over a copy.
export async function monitorPage(database:Database,cmd:Extract<Command,{action:'list'}>):Promise<MonitorPage|null> {
  if (federationDisabled()) return null;
  return database.transaction(async tx=>{
    await tx.execute(sql`set local statement_timeout = '4s'`);
    await tx.execute(sql`select pg_advisory_xact_lock_shared(${PANIC_LOCK_ID})`);
    const [panic]=await tx.select({active:panicState.isEncrypted}).from(panicState).limit(1);
    if (panic?.active) return null;
    const valid=!!await localCanary(tx);
    const now=sql`${new Date(Date.now()).toISOString()}::timestamp`;
    const filter=cmd.filter==='all'?sql`true`:cmd.filter==='attention'
      ? sql`state not in ('local','closed','verified')`:sql`state=${cmd.filter}`;
    const after=cmd.after?sql`(hash,id) > (${cmd.after.hash},${cmd.after.id})`:sql`true`;
    const match=cmd.search?sql`(strpos(lower(name),lower(${cmd.search}))>0 or
      strpos(hash,lower(${cmd.search}))=1 or strpos(id,lower(${cmd.search}))=1)`:sql`true`;
    const [result]=await tx.execute(sql`
      with partners as (
        select category,count(distinct l.id) as n,
          count(distinct l.id) filter(where l.state='active' and l.remote_epoch is not null
            and l.canary_until>${now}) as active
        from federation_links l cross join lateral jsonb_array_elements_text(l.exports) exports(category)
        where l.state<>'revoked' group by category
      ), channels as (
        select w.case_id, count(distinct w.link_id) as n,
          min(w.checked) as oldest,
          bool_or(l.state is distinct from 'active' or l.remote_epoch is null
            or l.canary_until is null or l.canary_until <= ${now}) as paused,
          bool_or(w.checked is not null and w.generation is distinct from l.generation) as changed,
          count(distinct nullif(w.operator,'')) as operators, count(distinct nullif(w.zone,'')) as zones
        from federation_watches w left join federation_links l on l.id=w.link_id group by w.case_id
      ), diagnostics as (
        select c.hash,c.case_id as id,t.name,
          coalesce(t.is_active and t.is_approved,false) as visible,
          case when v.id is not null then 'storage' else 'mandate' end as scope,
          coalesce(v.mandate::jsonb->'body'->>'kind'='illustrated-v1',false) as illustrated,
          c.copies,extract(epoch from c.confirmed)*1000 as confirmed,
          case
            when c.closed then 'closed'
            when s.withdrawal is not null or v.withdrawal is not null or c.diagnosis='withdrawn' then 'withdrawn'
            when (v.id is null)=(s.id is null) or a.n is distinct from 2 then 'invalid'
            when c.mandate_until <= ${now} then 'expired'
            when t.id is null or not t.is_active or t.uploader_id is null or c.diagnosis='changed' then 'changed'
            when not ${valid} or a.paused then 'paused'
            when a.operators<2 or a.zones<2 then 'shared'
            when a.changed or c.mandate_until is null then 'stale'
            when c.copies>0 and a.oldest<=${now} - ${FRESH} * interval '1 millisecond' then 'stale'
            when c.diagnosis='verified' and (c.valid_until is null or c.valid_until<=${now} or c.copies<>2) then 'stale'
            when c.diagnosis in ('verified','waiting','lost','expired') then c.diagnosis
            else 'stale'
          end as state
        from federation_coverage c left join torrents t on t.info_hash=c.hash
          left join channels a on a.case_id=c.case_id
          left join succession_cases s on s.id=c.case_id left join federation_vault v on v.id=c.case_id
        union all
        select t.info_hash,'',t.name,true,'none',false,0,null,
          case when p.n is null then 'local'
            when t.torrent_data is null or octet_length(t.torrent_data)=0 then 'invalid'
            when octet_length(t.torrent_data)>${MAX_BYTES} then 'large'
            when not ${valid} or p.active<p.n and p.active<2 then 'paused'
            when p.active<2 then 'single' else 'untracked' end
        from torrents t left join partners p on p.category=t.category_id
        where t.is_approved and t.is_active and t.uploader_id is not null
          and not exists(select from federation_coverage c where c.hash=t.info_hash and not c.closed)
      ), found as materialized (
        select * from diagnostics where ${match}
      ), page as (
        select hash,id,name,visible,scope,illustrated,state,confirmed,
          case when state in ('verified','waiting','lost') then copies else 0 end as copies
        from found where ${filter} and ${after} order by hash,id limit ${monitorPageSize+1}
      )
      select count(*)::int as total,count(*) filter(where state='verified')::int as verified,
        count(*) filter(where state not in ('local','closed','verified'))::int as attention,
        (select jsonb_agg(page order by hash,id) from page) as entries from found
    `);
    if (!result) return null;
    const rows=z.array(rowSchema).parse(result.entries ?? []);
    const last=rows[monitorPageSize-1];
    const next=last && rows.length>monitorPageSize?{hash:last.hash,id:last.id}:null;
    return {rows:rows.slice(0,monitorPageSize),next,total:Number(result.total),
      verified:Number(result.verified),attention:Number(result.attention)};
  });
}

// Never reopen a link or change a moderation decision. Validate each selected
// local case again, even if an administrator has kept the page open for hours.
export async function queueChecks(database:Database,ids:string[]) {
  if (federationDisabled()) return null;
  return locked(database,async tx=>{
    if (!await localCanary(tx)) return null;
    const now=Date.now();
    const pairs=await tx.select().from(watches).where(inArray(watches.caseId,ids));
    const active=await tx.select({id:links.id,remoteEpoch:links.remoteEpoch,canaryUntil:links.canaryUntil}).from(links).where(eq(links.state,'active'));
    const entries=await tx.select({id:coverage.caseId,closed:coverage.closed,diagnosis:coverage.diagnosis}).from(coverage)
      .where(inArray(coverage.caseId,ids));
    const queued:string[]=[];
    for (const id of ids) {
      const open=entries.filter(r=>r.id===id && !r.closed);
      if (!open.length) continue;
      const pair=pairs.filter(w=>w.caseId===id);
      if (pair.length!==2 || !pair.every(w=>active.some(l=>l.id===w.linkId && l.remoteEpoch && l.canaryUntil && !expired(l,now)))) continue;
      const doc=await dossier(tx,id).catch(()=>null);
      if (!doc || doc.custodyLink || (!doc.withdrawal && doc.grant.body.until<=now)) continue;
      if (!doc.withdrawal && (!independent(pair) || open.every(r=>r.diagnosis==='changed'))) continue;
      queued.push(id);
    }
    if (queued.length) await tx.update(watches).set({due:new Date(now)}).where(inArray(watches.caseId,queued));
    return {queued,refused:ids.filter(id=>!queued.includes(id))};
  });
}
