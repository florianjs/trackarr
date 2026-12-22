import assert from 'node:assert/strict';
import { names, summary } from './metrics';
import type { Name } from './services';

export const rates = {a:500,b:100,c:200} as const;
export const swarms = 32;
export const recoveryBatches = 8;
export const plan = [false,true,true,false,true,false,false,true];

export type Timing = {duration:number; burstAt:number; recoveryAt:number|null};
export const standard = {duration:8,burstAt:0,recoveryAt:null};

// Each network state gets all five schedules, then the same five in reverse.
// The two early-burst experiments share their controls. Moving both events
// would exceed the 100 pending proposals per recipient in a single run.
const schedules:Timing[] = [
  {duration:10,burstAt:0,recoveryAt:null},
  {duration:10,burstAt:2,recoveryAt:0},
  {duration:10,burstAt:0,recoveryAt:2},
  {duration:10,burstAt:2,recoveryAt:null},
  {duration:10,burstAt:0,recoveryAt:0},
];
const pairs=schedules.map((schedule,i)=>[schedule,schedules[(i+2)%schedules.length]!]);
export const timingPlan=[...pairs,...[...pairs].reverse()].flat();

export function arrivals(rate:number,{duration,burstAt}:Timing=standard) {
  assert(Number.isInteger(burstAt) && burstAt>=0 && burstAt<duration);
  return Array.from({length:duration},(_,second)=>{
    const count=rate*(second===burstAt?2:1);
    return Array.from({length:count},(_,i)=>second*1000+i*1000/count);
  }).flat();
}

export type Endpoint = {name:Name; announce:string; owner:string; reader:string};
export type Samples = {name:Name; latency:number[]; lag:number[]; bytes:number};
export type Traffic = {start:number; end:number; sites:Samples[]; range?:{first:number;last:number}};
export type Window = {blocked:boolean; rebuilding:boolean; traffic:Traffic};

export function checkTraffic(traffic:Traffic,{duration,burstAt}:Timing=standard) {
  assert.deepEqual(traffic.sites.map(s=>s.name),names);
  return traffic.sites.map(({name,latency,lag,bytes})=>{
    const rate=rates[name];
    assert.equal(latency.length,rate*(duration+1));
    assert.equal(lag.length,latency.length);
    assert(Number.isSafeInteger(bytes) && bytes>0);
    const from=rate*burstAt,to=from+rate*2;
    return {name,rate,bytes,latency:summary(latency),lag:summary(lag),
      burst:summary(latency.slice(from,to)),steady:summary([...latency.slice(0,from),...latency.slice(to)])};
  });
}

export function comparisons(windows:Window[],timed=false) {
  assert(timed ? windows.length===timingPlan.length : windows.length===4 || windows.length===8);
  windows.forEach((window,i)=>{
    assert.equal(window.blocked,i%2===1);
    assert.equal(window.rebuilding,timed ? timingPlan[i]!.recoveryAt!==null : plan[i]);
    checkTraffic(window.traffic,timed ? timingPlan[i] : standard);
  });
  if(!timed) return compare(windows);
  return schedules.filter(t=>t.recoveryAt!==null).flatMap(timing=>{
    const matches=windows.filter((_,i)=>{
      const t=timingPlan[i]!;
      return t.burstAt===timing.burstAt && (t.recoveryAt===null || t.recoveryAt===timing.recoveryAt);
    });
    assert.equal(matches.length,8);
    return compare(matches,timing);
  });
}

export function compare(windows:Window[],timing?:Timing,variant=(w:Window,_i:number)=>w.rebuilding) {
  return names.flatMap((name,index)=>[false,true].map(blocked=>{
    const group=(enabled:boolean)=>windows.filter((w,i)=>w.blocked===blocked && variant(w,i)===enabled)
      .map(w=>w.traffic.sites[index]!);
    const controls=group(false).map(s=>s.latency);
    const baseline=summary(controls.flat());
    const recovery=summary(group(true).flatMap(s=>s.latency));
    const spread=(key:'p95'|'p99')=>{
      const values=controls.map(samples=>summary(samples)[key]);
      return Math.max(...values)/Math.min(...values);
    };
    assert(baseline.p95>0);
    const p95=recovery.p95/baseline.p95;
    const p99=recovery.p99/baseline.p99;
    const noisy=controls.length===1 ? null : spread('p95')>1.05 || spread('p99')>1.10;
    const bySecond=timing && Array.from({length:timing.duration},(_,second)=>{
      const rate=rates[name];
      const start=rate*(second+Number(second>timing.burstAt));
      const end=start+rate*(second===timing.burstAt?2:1);
      const period=(rebuilding:boolean)=>{
        const samples=group(rebuilding);
        return {latency:summary(samples.flatMap(s=>s.latency.slice(start,end))),
          lag:summary(samples.flatMap(s=>s.lag.slice(start,end)))};
      };
      return {second,baseline:period(false),recovery:period(true)};
    });
    return {name,blocked,timing,bySecond,baseline,recovery,delta95:(p95-1)*100,delta99:(p99-1)*100,
      spread95:controls.length>1 ? (spread('p95')-1)*100 : null,
      spread99:controls.length>1 ? (spread('p99')-1)*100 : null,
      noisy,over:p95>1.05 || p99>1.10};
  }));
}
