import assert from 'node:assert/strict';
import { summary } from './metrics';
import { swarms } from './workload';
import type { RemoteSamples } from './handler';
import type { readSummary } from './reads';

// G/S/S/G in each network state. Both successors recover in every window.
export const warmupPlan = ['grouped','grouped','staggered','staggered',
  'staggered','staggered','grouped','grouped'] as const;
// Twelve windows use 96 pending listings per successor (limit 100).
export const batchPlan = ['grouped','grouped','batched','batched','staggered','staggered',
  'staggered','staggered','batched','batched','grouped','grouped'] as const;
export type Warmup = typeof batchPlan[number];
export const leadMs=28_000;

export function warmupOffsets(mode:Warmup) {
  // Same mean insertion time. With the unmodified 30 s lifetime, expect
  // expirations from 2 to 8.2 seconds into the measured ten seconds.
  const size=mode==='grouped' ? swarms : mode==='batched' ? 8 : 1;
  return Array.from({length:swarms},(_,i)=>Math.floor(i/size)*size*200+(size-1)*100);
}

// Sliding half-open windows avoid splitting a burst at a fixed bin edge.
export function peakKeys(events:{startUs:number;keys:number}[],widthUs:number) {
  assert(Number.isFinite(widthUs) && widthUs>0);
  const ordered=[...events].sort((a,b)=>a.startUs-b.startUs);
  let left=0,keys=0,peak=0;
  for(const event of ordered) {
    while(ordered[left]!.startUs<=event.startUs-widthUs) keys-=ordered[left++]!.keys;
    keys+=event.keys;
    peak=Math.max(peak,keys);
  }
  return peak;
}

export function warmupStats(site:RemoteSamples & {reads:number[][];socketWaitMs:number[]},
  trace:ReturnType<typeof readSummary>,start:number,seedUs:number[],mode:Warmup) {
  assert.equal(site.name,trace.name);
  const from=Math.min(...site.arrivalUs);
  const until=Math.max(...site.arrivalUs.map((v,i)=>v+site.handlerUs[i]!));
  const events=trace.events.filter(e=>e.kind==='torrent' && e.startUs>=from && e.startUs<=until);
  const count=events.reduce((n,e)=>n+e.keys,0);
  assert.equal(count,swarms,'Expected a full torrent refresh during traffic');
  assert.equal(seedUs.length,swarms);
  const offsets=warmupOffsets(mode);
  const refreshMs:number[]=[];
  const slots=new Set<number>();
  const loadWaitUs:number[]=[];
  for(const [i,row] of site.reads.entries()) {
    if(!(row[4]!&2)) continue;
    const slot=i%swarms;
    slots.add(slot);
    const age=(site.arrivalUs[i]!-seedUs[slot]!)/1000;
    assert(age>=29_999 && age<32_000,'Unexpected refresh age');
    refreshMs.push(age);
    loadWaitUs.push(row[1]!/1000);
  }
  assert.equal(slots.size,swarms);
  assert.equal(refreshMs.length,swarms,'Expected one refresh per torrent');
  const errorMs=seedUs.map((v,i)=>Math.abs(v/1000-(start-leadMs+offsets[i]!)));
  assert(Math.max(...errorMs)<500,'Warmup missed its schedule');
  return {name:site.name,mode,seedUs,maxErrorMs:Math.max(...errorMs),refreshMs:summary(refreshMs),
    keys:count,batches:events.length,peak100ms:peakKeys(events,100_000),peak1s:peakKeys(events,1_000_000),
    loadWaitUs:summary(loadWaitUs),torrentWaitUs:summary(site.reads.map(r=>r[1]!/1000)),
    socketWaitMs:summary(site.socketWaitMs),handlerUs:summary(site.handlerUs),clientMs:summary(site.latency)};
}
