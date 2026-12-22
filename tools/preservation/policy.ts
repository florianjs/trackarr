import { z } from 'zod';
import { isAbsolute, resolve } from 'node:path';

const id = z.string().regex(/^[a-z0-9][a-z0-9_-]{0,39}$/);
const directory = z.string().refine(value => isAbsolute(value) && resolve(value) === value && value !== '/');
const hash = z.string().regex(/^[a-f0-9]{40}$/);
const bytes = z.number().int().positive();
const offer = z.object({
  id, host:id, domain:id, root:directory, quota:bytes, rate:bytes.min(1024),
  hours:z.array(z.number().int().min(0).max(23)).min(1).max(24),
  until: z.iso.datetime(), draining:z.boolean().default(false),
}).strict();
const item = z.object({
  hash, target:z.number().int().min(1).max(8), allowed:z.array(id).min(1),
  library:directory.optional(), restoreTo:z.array(id).default([]),
}).strict();

export const policy = z.object({
  offers:z.array(offer).max(32), items:z.array(item).max(500),
  receivers:z.array(z.object({id, root:directory, rate:bytes.min(1024), quota:bytes}).strict()).max(32).default([]),
}).strict().superRefine((config,ctx)=>{
  const unique = (values:string[]) => new Set(values).size === values.length;
  const roots = [...config.offers,...config.receivers].map(row=>row.root);
  if (!unique([...config.offers,...config.receivers].map(row=>row.id)) ||
      !unique(config.items.map(row=>row.hash)) || !unique(roots) ||
      roots.some(path=>roots.some(other=>path.startsWith(other+'/'))) ||
      config.items.some(row=>row.library && roots.some(path=>path===row.library ||
        path.startsWith(row.library+'/') || row.library?.startsWith(path+'/'))) ||
      config.items.some(row=>row.allowed.some(key=>!config.offers.some(o=>o.id===key)) ||
        row.restoreTo.some(key=>!config.receivers.some(r=>r.id===key)))) {
    ctx.addIssue({code:'custom',message:'Duplicate, overlapping or unknown destination'});
  }
});

export type Policy = z.infer<typeof policy>;
export type Offer = Policy['offers'][number];
export type Item = Policy['items'][number];
export const DAY = 86_400_000;
export const openWindow = (o:Offer, now:number) =>
  Date.parse(o.until)>now && o.hours.includes(new Date(now).getUTCHours());

export function independent(o:Offer, active:Offer[]) {
  return !active.some(a=>a.host===o.host || a.domain===o.domain);
}

// The most offers that share neither a host nor a domain. Each offer links its
// host to its domain, so this is a maximum matching between the two sides.
export function largestSet(offers:Offer[]) {
  const taken = new Map<string,Offer>();
  function place(host:string, seen:Set<string>):boolean {
    for (const o of offers) {
      if (o.host!==host || seen.has(o.domain)) continue;
      seen.add(o.domain);
      const rival = taken.get(o.domain);
      if (rival && !place(rival.host,seen)) continue;
      taken.set(o.domain,o);
      return true;
    }
    return false;
  }
  for (const host of new Set(offers.map(o=>o.host))) place(host,new Set());
  return [...taken.values()];
}

// How many new copies an independent set of this size needs, reusing the held
// ones where possible. Each round adds one pair along the cheapest path.
function fewestNew(held:Offer[], fresh:Offer[], size:number) {
  const edges = [...held.map(o=>({o,cost:0})),...fresh.map(o=>({o,cost:1}))]
    .map(e=>({...e,host:'h:'+e.o.host,domain:'d:'+e.o.domain}));
  const used = new Set<typeof edges[number]>();
  let total = 0;
  for (let n=0; n<size; n++) {
    const busy = new Set([...used].flatMap(e=>[e.host,e.domain]));
    const cost = new Map(edges.filter(e=>!busy.has(e.host)).map(e=>[e.host,0]));
    const via = new Map<string,typeof edges[number]>();
    for (let changed=true; changed;) {
      changed = false;
      for (const e of edges) {
        const [from,to,price] = used.has(e) ? [e.domain,e.host,-e.cost] : [e.host,e.domain,e.cost];
        const next = (cost.get(from)??Infinity)+price;
        if (next>=(cost.get(to)??Infinity)) continue;
        cost.set(to,next);
        via.set(to,e);
        changed = true;
      }
    }
    const ends = edges.map(e=>e.domain).filter(d=>!busy.has(d) && cost.has(d));
    if (!ends.length) return Infinity;
    let node = ends.reduce((a,b)=>cost.get(b)!<cost.get(a)! ? b : a);
    total += cost.get(node)!;
    for (let e=via.get(node); e; e=via.get(node)) {
      if (used.delete(e)) node = e.domain;
      else { used.add(e); node = e.host; }
    }
  }
  return total;
}

// The next copy to make: the best ranked one that leads to the largest set
// with the fewest new copies. A held copy may end up outside that set.
export function plan(ranked:Offer[], held:Offer[], target:number) {
  const goal = Math.min(target,largestSet([...held,...ranked]).length);
  if (goal<=largestSet(held).length) return;
  let best = Infinity, pick:Offer|undefined;
  for (const o of ranked) {
    const rest = (other:Offer)=>independent(other,[o]);
    const needed = fewestNew(held.filter(rest),ranked.filter(rest),goal-1);
    if (needed<best) { best = needed; pick = o; }
  }
  return pick;
}

// A withdrawal blocks its item, then clears the report, without waiting for the
// writer. Check again after every write: either its clear comes last, or the
// block is visible here.
export async function publishAllowed<T>(proofs:T[], publish:(proofs:T[])=>Promise<void>, isBlocked:(proof:T)=>Promise<boolean>) {
  for (;;) {
    await publish(proofs);
    const blocked = await Promise.all(proofs.map(isBlocked));
    if (!blocked.includes(true)) return proofs;
    proofs = proofs.filter((_,i)=>!blocked[i]);
  }
}

export function candidates(item:Item, size:number, online:Offer[], held:Offer[], used:(o:Offer)=>number) {
  return online.filter(o=>!o.draining && item.allowed.includes(o.id) && independent(o,held) &&
    used(o)+size<=o.quota).sort((a,b)=>used(a)/a.quota-used(b)/b.quota || b.rate-a.rate || a.id.localeCompare(b.id));
}
