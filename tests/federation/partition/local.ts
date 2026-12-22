import assert from 'node:assert/strict';
import { summary } from './metrics';
import { comparisons, plan, standard, type Samples, type Window } from './workload';
import { validDurations, type RemoteSamples } from './handler';

export type LocalSamples=RemoteSamples & {reads:number[][];headersMs:number[]};
export type Layout='shared'|'isolated';

// Keep healthy and interrupted waves together. Reverse the driver order
// for the second repetition of each network and recovery condition.
export const localPlan=plan.flatMap((_,i)=>{
  if(i%2) return [];
  const order:Layout[]=i%4===0?['shared','isolated']:['isolated','shared'];
  return order.flatMap(layout=>plan.slice(i,i+2).map(rebuild=>({
    layout,timing:{...standard,recoveryAt:rebuild?0:null},
  })));
});

export function checkLocalSamples(sites:Samples[]):asserts sites is LocalSamples[] {
  for(const s of sites) {
    assert('headersMs' in s && Array.isArray(s.headersMs));
    assert('arrivalUs' in s && Array.isArray(s.arrivalUs));
    assert('handlerUs' in s && validDurations(s.handlerUs,s.latency.length));
    assert('reads' in s && Array.isArray(s.reads) && s.reads.every(Array.isArray));
  }
}

export function phases(sample:LocalSamples) {
  const {name,headersMs,latency,handlerUs}=sample;
  assert(latency.length>0);
  assert.equal(headersMs.length,latency.length);
  assert(validDurations(handlerUs,latency.length));
  const rest=latency.map((ms,i)=>{
    const handler=handlerUs[i]!/1000;
    assert(handler>0 && handler<=headersMs[i]! && headersMs[i]!<=ms);
    return ms-handler;
  });
  const slow=latency.map((_,i)=>i).sort((a,b)=>latency[b]!-latency[a]!).slice(0,Math.ceil(latency.length/100));
  const tail=slow.reduce((sum,i)=>sum+latency[i]!,0);
  return {name,handlerUs:summary(handlerUs),outsideMs:summary(rest),
    beforeHeadersOutsideMs:summary(headersMs.map((ms,i)=>ms-handlerUs[i]!/1000)),
    afterHeadersMs:summary(latency.map((ms,i)=>ms-headersMs[i]!)),
    slowest:{count:slow.length,handlerShare:slow.reduce((sum,i)=>sum+handlerUs[i]!/1000,0)/tail}};
}

export function localComparisons(windows:Window[]) {
  assert.equal(windows.length,localPlan.length);
  return (['shared','isolated'] as const).map(layout=>{
    const group=windows.filter(w=>'layout' in w.traffic && w.traffic.layout===layout);
    assert.equal(group.length,plan.length);
    const internal=group.map(w=>({...w,traffic:{...w.traffic,sites:w.traffic.sites.map(s=>{
      assert('handlerUs' in s && validDurations(s.handlerUs,s.latency.length));
      return {...s,latency:s.handlerUs};
    })}}));
    return {layout,client:comparisons(group),handler:comparisons(internal)};
  });
}
