import { randomUUID } from 'node:crypto';
import { eq, sql } from 'drizzle-orm';
import { z } from 'zod';
import type { db } from '../db';
import { federationCapacity as capacity, federationLinks as links } from '../db/schema';
import { MAX_RESPONSE } from './protocol';
import { Overloaded } from './lease';

const rate=z.number().int().min(0).max(102400);
export const policySchema=z.object({
  input:rate, output:rate, peer:rate, restore:rate,
  parallel:z.number().int().min(1).max(4), disk:z.number().int().min(0).max(1048576),
}).strict();
export type Policy=z.infer<typeof policySchema>;
export const defaults:Policy={input:1024,output:1024,peer:512,restore:256,parallel:4,disk:1024};
const MiB=1024*1024;
const TTL=45_000;
const WAIT=330_000;
const amount=z.number().nonnegative();
const flow=z.object({
  id:z.string(),debt:amount,served:amount,seen:amount,waiting:amount,need:amount,manual:z.boolean().optional(),
}).strict();
const lane=z.object({
  debt:amount,manual:amount,streams:z.array(flow),bytes:amount,useful:amount,attempts:amount,
  delayed:amount,errors:amount,elapsed:amount,
}).strict();
const direction=z.enum(['input','output']);
type Direction=z.infer<typeof direction>;
const ticket=z.object({
  token:z.uuid(),id:z.string(),side:direction,start:amount,bytes:amount,manual:z.boolean(),
}).strict();
type Ticket=z.infer<typeof ticket>;
const ledgerSchema=z.object({at:amount,input:lane,output:lane,active:z.array(ticket).max(4)}).strict();
type Ledger=z.infer<typeof ledgerSchema>;
const emptyLane=()=>({debt:0,manual:0,streams:[],bytes:0,useful:0,attempts:0,delayed:0,errors:0,elapsed:0});
export const emptyLedger=(now:number):Ledger=>({at:now,input:emptyLane(),output:emptyLane(),active:[]});
type Database=typeof db;
type Tx=Parameters<Parameters<Database['transaction']>[0]>[0];
export type Request={side:Direction;id:string;max:number;manual?:boolean};
type Result={ticket:Ticket;retry?:never}|{ticket?:never;retry:number};

// Leaky buckets store consumed bytes. Bookings occupy space but never refill
// until settled. A crashed worker costs its full reservation, never a free retry.
export function advance(state:Ledger,limits:Policy,now:number) {
  const elapsed=Math.max(0,now-state.at);
  state.at=Math.max(now,state.at);
  const drain=(debt:number,rate:number)=>Math.max(0,debt-rate*1024*elapsed/1000);
  for (const side of ['input','output'] as const) {
    const l=state[side];
    l.debt=drain(l.debt,limits[side]);
    l.manual=drain(l.manual,limits.restore);
    for (const f of l.streams) {
      f.debt=drain(f.debt,limits.peer);
      if (f.waiting && state.at-f.waiting>WAIT) f.waiting=f.need=0;
    }
  }
  for (const t of [...state.active]) {
    if (state.at-t.start>=TTL) finish(state,t.token,t.bytes,0,true);
  }
  for (const side of ['input','output'] as const) {
    const l=state[side];
    l.streams=l.streams.filter(f=>f.debt || state.at-f.seen<WAIT || f.waiting);
  }
}

export function book(state:Ledger,p:Policy,request:Request):Result {
  const {side,id,max,manual=false}=request;
  const l=state[side];
  l.attempts++;
  const active=state.active.filter(t=>t.side===side);
  const held=active.reduce((n,t)=>n+t.bytes,0);
  const reserved=active.filter(t=>t.manual).reduce((n,t)=>n+t.bytes,0);
  const same=active.filter(t=>t.id===id);
  const peerHeld=same.reduce((n,t)=>n+t.bytes,0);
  let stream=l.streams.find(f=>f.id===id);
  if (!stream) {
    // Limit history even if an operator keeps replacing partners.
    if (l.streams.length>=64) { l.delayed++; return {retry:60}; }
    stream={id,debt:0,served:Math.min(...l.streams.map(f=>f.served),l.bytes),seen:state.at,waiting:0,need:0};
    l.streams.push(stream);
  }
  stream.seen=state.at;
  const site=MAX_RESPONSE-l.debt-held;
  const peer=MAX_RESPONSE-stream.debt-peerHeld;
  const task=manual ? 2*MiB-l.manual-reserved : MAX_RESPONSE;
  const need=manual?max:Math.max(1024,Math.min(max,stream.manual?0:stream.need));
  // Least bytes served goes first among blocked channels, FIFO for ties.
  // Reserve only the head's outstanding need. Other sites can borrow the rest.
  const queue=l.streams.filter(f=>f.waiting && (!f.manual || p.restore>0)).sort((a,b)=>a.served-b.served || a.waiting-b.waiting);
  const head=queue[0];
  // A paused or depleted recovery allocation must not strand catalogue
  // capacity. Protect at most what the head could spend from its own bucket.
  const share=head ? Math.max(0,Math.min(head.need,MAX_RESPONSE-head.debt,
    head.manual ? 2*MiB-l.manual-reserved : MAX_RESPONSE)) : 0;
  const protectedBytes=head && head!==stream && head.served<=stream.served ? share : 0;
  const taskFree=manual && head?.manual ? task-protectedBytes : task;
  const free=Math.floor(Math.min(site-protectedBytes,peer,taskFree,max));
  const enabled=p[side]>0 && p.peer>0 && (!manual || p.restore>0);
  if (!enabled || state.active.length>=p.parallel || same.length || free<need) {
    l.delayed++;
    if (enabled && !stream.waiting && !same.length) {
      stream.waiting=state.at;
      stream.manual=manual;
      stream.need=state.active.length>=p.parallel || held>0 ? max : need;
    }
    const delay=(remaining:number,rate:number)=>rate ? (need-remaining)/(rate*1024) : 300;
    return {retry:Math.min(300,Math.max(1,Math.ceil(Math.max(delay(site,p[side]),delay(peer,p.peer),
      manual?delay(taskFree,p.restore):0))))};
  }
  stream.waiting=stream.need=0;
  stream.manual=false;
  const grant={token:randomUUID(),side,id,start:state.at,bytes:free,manual};
  state.active.push(grant);
  return {ticket:grant};
}

export function finish(state:Ledger,token:string,bytes:number,useful:number,failed=false,needed=0) {
  const index=state.active.findIndex(t=>t.token===token);
  if (index<0) return false;
  const t=state.active.splice(index,1)[0]!;
  if (!Number.isSafeInteger(bytes) || bytes<0 || bytes>t.bytes) throw new Error('Invalid federation charge');
  const l=state[t.side];
  const f=l.streams.find(s=>s.id===t.id)!;
  f.debt+=bytes;
  f.served+=bytes;
  l.bytes+=bytes;
  l.useful+=Math.min(bytes,useful);
  l.debt+=bytes;
  l.elapsed+=state.at-t.start;
  if (t.manual) l.manual+=bytes;
  if (failed) l.errors++;
  if (needed>0) {
    l.delayed++;
    f.manual=t.manual;
    f.waiting ||= state.at;
    f.need=Math.min(MAX_RESPONSE,needed);
  }
  return true;
}

const blank=(value:unknown)=>value && typeof value==='object' && !Array.isArray(value) && !Object.keys(value).length;

// Serialize only ledger changes, never an HTTP exchange. Use the database
// clock after taking the row lock so all replicas share a single timeline.
async function update<T>(tx:Tx,fn:(state:Ledger,policy:Policy,used:number,revision:number)=>T) {
  const [row]=await tx.select().from(capacity).where(eq(capacity.id,1)).for('update');
  if (!row) throw new Error('Federation capacity unavailable');
  const [clock]=await tx.select({ms:sql<number>`floor(extract(epoch from clock_timestamp()) * 1000)::float8`})
    .from(capacity).where(eq(capacity.id,1));
  const policy=blank(row.policy)?{...defaults}:policySchema.parse(row.policy);
  const state=blank(row.ledger)?emptyLedger(clock!.ms):ledgerSchema.parse(row.ledger);
  advance(state,policy,clock!.ms);
  const result=fn(state,policy,row.usedBytes,row.revision);
  await tx.update(capacity).set({ledger:state,policy}).where(eq(capacity.id,1));
  return result;
}

export type CapacityReport=NonNullable<Awaited<ReturnType<typeof capacityReport>>>;
export async function capacityReport(database:Database,change?:{policy:Policy;revision:number}) {
  return database.transaction(async tx=>{
    const report=await update(tx,(state,p,used,revision)=>{
      if (change) {
        if (revision!==change.revision) return null;
        Object.assign(p,policySchema.parse(change.policy));
      }
      const totals=({bytes,useful,attempts,delayed,errors,elapsed,streams}:Ledger['input'])=>({
        bytes,useful,attempts,delayed,errors,elapsed,waiting:streams.filter(f=>f.waiting).length,
      });
      return {policy:p,used,revision:revision+(change?1:0),active:state.active.length,
        input:totals(state.input),output:totals(state.output)};
    });
    if (report && change) await tx.update(capacity).set({revision:report.revision}).where(eq(capacity.id,1));
    return report;
  });
}

export async function reserve(database:Database,request:Request) {
  const result=await database.transaction(tx=>update(tx,(state,p)=>book(state,p,request)));
  if (!result.ticket) throw new Overloaded(String(result.retry));
  return result.ticket;
}

export async function settle(database:Database,t:Ticket,bytes:number,useful:number,failed=false,needed=0) {
  const valid=await database.transaction(async tx=>{
    // Keep the link-before-ledger lock order used by catalogue imports.
    if (!failed && bytes) {
      const field=t.side==='input'?'receivedBytes':'sentBytes';
      await tx.update(links).set({[field]:sql`${links[field]} + ${bytes}`}).where(eq(links.id,t.id));
    }
    const ok=await update(tx,state=>finish(state,t.token,bytes,useful,failed,needed));
    if (!ok && !failed && bytes) throw new Overloaded('30');
    return ok;
  });
  if (!valid) throw new Overloaded('30');
}

class DeferredPacket extends Overloaded {
  constructor(readonly request:Request,retry:number) { super(String(retry)); }
}

// The packet and any accompanying changes must roll back together. Record
// only the waiting partner after rollback so a second operator cannot keep
// spending the next available allowance before this one retries.
export async function rememberDelay(database:Database,error:unknown):Promise<never> {
  if (error instanceof DeferredPacket) {
    await database.transaction(tx=>update(tx,(state,p)=>{
      const result=book(state,p,error.request);
      if (result.ticket) finish(state,result.ticket.token,0,0,false,error.request.max);
    }));
  }
  throw error;
}

export async function manualCharge(tx:Tx,side:Direction,id:string,packet:unknown,useful:number) {
  const bytes=Buffer.byteLength(JSON.stringify(packet));
  await update(tx,(state,p)=>{
    const request={side,id,max:bytes,manual:true};
    const result=book(state,p,request);
    if (!result.ticket) throw new DeferredPacket(request,result.retry);
    finish(state,result.ticket.token,bytes,useful);
  });
}

export async function diskChange(tx:Tx,delta:number,trackedByVault=false) {
  if (!delta) return;
  const [row]=await tx.select().from(capacity).where(eq(capacity.id,1)).for('update');
  if (!row) throw new Error('Federation capacity unavailable');
  const p=blank(row.policy)?defaults:policySchema.parse(row.policy);
  if (delta>0 && row.usedBytes+delta>p.disk*MiB) throw new Overloaded('300');
  if (!trackedByVault) await tx.update(capacity).set({usedBytes:Math.max(0,row.usedBytes+delta)}).where(eq(capacity.id,1));
}
