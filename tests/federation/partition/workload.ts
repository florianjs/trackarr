import assert from 'node:assert/strict';
import { names, summary } from './metrics';
import type { Name } from './services';

export const rates = {a:500,b:100,c:200} as const;
export const swarms = 32;
export const seconds = 8;
export const plan = [false,true,true,false,true,false,false,true];

export function arrivals(rate:number) {
  // Double the first second everywhere, including the control windows.
  return Array.from({length:rate*(seconds+1)},(_,i)=>
    i<rate*2 ? i*500/rate : (i-rate)*1000/rate);
}

export type Endpoint = {name:Name; announce:string; owner:string; reader:string};
export type Samples = {name:Name; latency:number[]; lag:number[]; bytes:number};
export type Traffic = {start:number; end:number; sites:Samples[]};
export type Window = {blocked:boolean; rebuilding:boolean; traffic:Traffic};

export function checkTraffic(traffic:Traffic) {
  assert.deepEqual(traffic.sites.map(s=>s.name),names);
  return traffic.sites.map(({name,latency,lag,bytes})=>{
    const rate=rates[name];
    assert.equal(latency.length,rate*(seconds+1));
    assert.equal(lag.length,latency.length);
    assert(Number.isSafeInteger(bytes) && bytes>0);
    return {name,rate,bytes,latency:summary(latency),lag:summary(lag),
      burst:summary(latency.slice(0,rate*2)),steady:summary(latency.slice(rate*2))};
  });
}

export function comparisons(windows:Window[]) {
  assert(windows.length===4 || windows.length===8);
  windows.forEach((window,i)=>{
    assert.equal(window.blocked,i%2===1);
    assert.equal(window.rebuilding,plan[i]);
    checkTraffic(window.traffic);
  });
  return names.flatMap((name,index)=>[false,true].map(blocked=>{
    const group=(rebuilding:boolean)=>windows.filter(w=>w.blocked===blocked && w.rebuilding===rebuilding)
      .map(w=>w.traffic.sites[index]!.latency);
    const controls=group(false);
    const baseline=summary(controls.flat());
    const recovery=summary(group(true).flat());
    const spread=(key:'p95'|'p99')=>{
      const values=controls.map(samples=>summary(samples)[key]);
      return Math.max(...values)/Math.min(...values);
    };
    assert(baseline.p95>0);
    const p95=recovery.p95/baseline.p95;
    const p99=recovery.p99/baseline.p99;
    const noisy=controls.length===1 ? null : spread('p95')>1.05 || spread('p99')>1.10;
    return {name,blocked,baseline,recovery,delta95:(p95-1)*100,delta99:(p99-1)*100,
      spread95:controls.length>1 ? (spread('p95')-1)*100 : null,
      spread99:controls.length>1 ? (spread('p99')-1)*100 : null,
      noisy,over:p95>1.05 || p99>1.10};
  }));
}
