import assert from 'node:assert/strict';
import { z } from 'zod';
import { summary } from './metrics';
import type { RemoteSamples } from './handler';

const kinds=['user','torrent','snatch'] as const;
const event=z.object({
  kind:z.enum([...kinds,'settings']),startUs:z.number().int().positive(),
  durationNs:z.number().int().nonnegative(),keys:z.number().int().min(0).max(128),
  completed:z.literal(true),
}).strict();
const journal=z.object({events:z.array(event).max(8192),dropped:z.literal(0)}).strict();

// Three cumulative durations in ns and two bit masks, in the same order.
// A loader is elected once per cold key. Other callers can wait on it.
export function readSummary(site:RemoteSamples & {reads:number[][]},input:unknown) {
  const {events}=journal.parse(input);
  assert.equal(site.reads.length,site.handlerUs.length);
  const lookups=kinds.map(kind=>({kind,waitUs:[] as number[],loads:0}));
  for(const [i,row] of site.reads.entries()) {
    assert(row.length===5 && row.every(v=>Number.isSafeInteger(v) && v>=0));
    const seen=row[3]!,loads=row[4]!;
    assert((seen===3 || seen===7) && loads<=7 && (loads&seen)===loads);
    assert(row[0]!+row[1]!+row[2]!<=Math.round(site.handlerUs[i]!*1000));
    for(const [j,l] of lookups.entries()) {
      if(seen&(1<<j)) l.waitUs.push(row[j]!/1000);
      else assert.equal(row[j],0);
      if(loads&(1<<j)) l.loads++;
    }
  }
  for(const e of events) assert.equal(e.keys===0,e.kind==='settings');
  const first=Math.min(...site.arrivalUs);
  const last=Math.max(...site.arrivalUs.map((at,i)=>at+site.handlerUs[i]!));
  // Keep the entire journal, including warmup and inter-window settings ticks.
  const during=events.filter(e=>e.startUs<=last && e.startUs+e.durationNs/1000>=first);
  const caches=lookups.map(({kind,waitUs,loads})=>{
    const batches=during.filter(e=>e.kind===kind);
    const keys=batches.reduce((n,e)=>n+e.keys,0);
    assert.equal(keys,loads,'Unmatched database reads on '+site.name+' / '+kind);
    return {kind,loads,waitUs:waitUs.length?summary(waitUs):null,
      batches:batches.length,keys,dbUs:batches.length?summary(batches.map(b=>b.durationNs/1000)):null};
  });
  return {name:site.name,caches,settings:during.filter(e=>e.kind==='settings').length,events};
}
