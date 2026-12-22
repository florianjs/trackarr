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

// Keep the ranking, but pass over a choice that would block a larger set.
export function plan(ranked:Offer[], missing:number) {
  const reachable = Math.min(missing,largestSet(ranked).length);
  return ranked.find(o=>1+largestSet(ranked.filter(other=>independent(other,[o]))).length>=reachable);
}

export function candidates(item:Item, size:number, online:Offer[], held:Offer[], used:(o:Offer)=>number) {
  return online.filter(o=>!o.draining && item.allowed.includes(o.id) && independent(o,held) &&
    used(o)+size<=o.quota).sort((a,b)=>used(a)/a.quota-used(b)/b.quota || b.rate-a.rate || a.id.localeCompare(b.id));
}
