import assert from 'node:assert/strict';
import { summary } from './metrics';
import { checkTraffic, compare, type Samples, type Window, type Timing } from './workload';
import { batchPlan, warmupPlan } from './warmup';

export type RemoteSamples=Samples & {arrivalUs:number[];handlerUs:number[]};
const recovery={duration:10,burstAt:0,recoveryAt:2};
// Bracket both repetitions with controls on each route.
export const remotePlan:Timing[]=[false,true,false,false,true,false].flatMap(active=>
  Array.from({length:2},()=>({...recovery,recoveryAt:active?2:null})));

export function checkHandlers(traffic:{start:number;end:number;sites:RemoteSamples[]}) {
  const ranges=traffic.sites.map(({handlerUs,arrivalUs,latency})=>{
    assert.equal(handlerUs.length,latency.length);
    assert.equal(arrivalUs.length,latency.length);
    for(const [i,elapsed] of handlerUs.entries()) {
      assert(elapsed>0 && elapsed<=latency[i]!*1000,'Inconsistent handler duration');
      assert(Number.isSafeInteger(arrivalUs[i]));
    }
    const first=Math.min(...arrivalUs)/1000,last=Math.max(...arrivalUs)/1000;
    assert(Math.abs(first-traffic.start)<1000 && Math.abs(last-traffic.end)<1000,'Misaligned driver');
    return {first,last};
  });
  return {first:Math.max(...ranges.map(r=>r.first)),last:Math.min(...ranges.map(r=>r.last))};
}

export const prefillSchedule=warmupPlan.map(()=>recovery);
export const batchSchedule=batchPlan.map(()=>recovery);

export function batchComparisons(windows:Window[]) {
  assert.equal(windows.length,batchPlan.length);
  // Both comparisons reuse the exact same grouped controls in the same order.
  const pair=(exclude:'staggered'|'batched')=>
    remoteComparisons(windows.filter((_,i)=>batchPlan[i]!==exclude),true);
  return {batched:pair('staggered'),staggered:pair('batched')};
}

export function remoteComparisons(windows:Window[],warmup=false) {
  const schedule=warmup ? prefillSchedule : remotePlan;
  assert.equal(windows.length,schedule.length);
  const internal=windows.map((w,i)=>{
    const timing=schedule[i]!;
    assert.equal(w.blocked,i%2===1);
    assert.equal(w.rebuilding,timing.recoveryAt!==null);
    checkTraffic(w.traffic,timing);
    const sites=w.traffic.sites.map(sample=>{
      assert('handlerUs' in sample && validDurations(sample.handlerUs,sample.latency.length));
      return {...sample,latency:sample.handlerUs};
    });
    return {...w,traffic:{...w.traffic,sites}};
  });
  const variant=warmup ? (_:Window,i:number)=>warmupPlan[i]==='staggered' : undefined;
  return {client:compare(windows,recovery,variant),handler:compare(internal,recovery,variant)};
}

export function validDurations(value:unknown,n:number):value is number[] {
  return Array.isArray(value) && value.length===n && value.every(us=>Number.isFinite(us) && us>0);
}

// Server-clock bins include only arrivals in the nominal window. Keep all
// samples in the whole-window comparisons, including early and late tails.
export function serverPeriods(samples:RemoteSamples[],start:number,duration:number) {
  return samples.map(site=>{
    const bins=Array.from({length:duration},()=>[] as number[]);
    let outside=0;
    site.arrivalUs.forEach((us,i)=>{
      const bin=bins[Math.floor((us-start*1000)/1e6)];
      if(bin) bin.push(site.handlerUs[i]!);
      else outside++;
    });
    return {name:site.name,outside,byArrivalSecondUs:bins.map(bin=>bin.length ? summary(bin) : null)};
  });
}
