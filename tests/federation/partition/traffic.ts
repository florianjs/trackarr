import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { createInterface } from 'node:readline';
import { setTimeout as sleep } from 'node:timers/promises';
import { checkHandlers } from './handler';
import { readSummary } from './reads';
import { checkLocalSamples, phases, type Layout } from './local';
import { stop } from '../v1/cluster';
import { checkTraffic, type Traffic, type Timing } from './workload';
import type { Name, Site } from './services';
import type { Recovery } from './rebuild';

function worker(sites:Site[],trackers:Map<Name,string>,timing:Timing,trace:boolean) {
  const child=spawn(process.execPath,['--import','tsx','tests/federation/partition/driver.ts'],{
    stdio:['pipe','pipe','inherit'],env:{PATH:process.env.PATH},
  });
  const done=once(child,'exit');
  const lines=createInterface({input:child.stdout})[Symbol.asyncIterator]();
  child.stdin.on('error',()=>{}); // Early exit is checked below.
  child.stdin.write(JSON.stringify({timing,trace,sites:sites.map(s=>({
    name:s.name,announce:trackers.get(s.name),owner:s.owner,reader:s.passkey,
  }))})+'\n');
  if(!trace) child.stdin.end();
  return {
    ready:async()=> (await lines.next()).value,
    go:(start:number)=>child.stdin.end(start+'\n'),
    async read(start:number) {
      const line=await lines.next();
      assert.equal((await done)[0],0,'HTTP driver failed');
      assert(!line.done);
      const traffic:Traffic=JSON.parse(line.value);
      assert.equal(traffic.start,start);
      assert.deepEqual(traffic.sites.map(s=>s.name),sites.map(s=>s.name));
      return traffic;
    },
    close:()=>stop(child),
  };
}

export async function driver(sites:Site[],trackers:Map<Name,string>,timing:Timing,
  layout?:Layout,journals?:Map<Name,()=>Promise<unknown>>) {
  const groups=layout==='isolated'?sites.map(site=>[site]):[sites];
  const workers=groups.map(group=>worker(group,trackers,timing,!!layout));
  const close=async()=>{await Promise.all(workers.map(w=>w.close()));};
  try {
    const ready=await Promise.all(workers.map(w=>w.ready()));
    const start=layout ? Date.now()+250 : Number(ready[0]);
    assert(Number.isSafeInteger(start) && start>0);
    if(layout) {
      assert(ready.every(line=>line==='READY'));
      for(const w of workers) w.go(start);
      while(Date.now()<start) await sleep(start-Date.now());
    }
    return {
      start,close,
      async read() {
        const results=await Promise.all(workers.map(w=>w.read(start)));
        const traffic:Traffic={start,end:Math.max(...results.map(t=>t.end)),sites:results.flatMap(t=>t.sites)};
        const stats=checkTraffic(traffic,timing);
        if(!layout) return {traffic,stats};
        assert(journals);
        const samples=traffic.sites;
        checkLocalSamples(samples);
        const range=checkHandlers({...traffic,sites:samples});
        const reads=await Promise.all(samples.map(async sample=>
          readSummary(sample,await journals.get(sample.name)!())));
        return {traffic:{...traffic,layout,range,reads,phases:samples.map(phases)},stats};
      },
    };
  } catch(error) {
    await close();
    throw error;
  }
}

// Reconcile the ledger across Nuxt catalogue responses and both manual
// delivery paths. The failed canary never reserves a bulk transfer.
export async function reconcile(job:Recovery,before:Awaited<ReturnType<Recovery['budgets']>>,
  traffic:Traffic,rebuild:Awaited<ReturnType<Recovery['rebuild']>>|null) {
  const after=await job.budgets();
  const usage=after.map((state,i)=>{
    const prior=before[i]!;
    const input=state.input.bytes-prior.input.bytes;
    const output=state.output.bytes-prior.output.bytes;
    assert.equal(state.input.errors,prior.input.errors);
    assert.equal(state.output.errors,prior.output.errors);
    return {name:'abcde'[i],input,output,catalogue:state.sent-prior.sent,
      delayed:state.output.delayed-prior.output.delayed+state.input.delayed-prior.input.delayed};
  });
  const manual=[0,0],received=[0,0];
  if (rebuild) {
    assert(rebuild.started>=traffic.start && rebuild.batches.at(-1)!.at<=traffic.end);
    for(const batch of rebuild.batches) {
      batch.sent.forEach(({slot,bytes},i)=>{
        manual[slot]=manual[slot]!+bytes;
        received[i]=received[i]!+bytes;
      });
    }
  }
  for (const [i,row] of usage.entries()) {
    const recovery=i===1 || i===2 ? manual[i-1]! : 0;
    assert.equal(row.output,row.catalogue+recovery,'Shared output ledger on '+row.name);
  }
  assert.equal(usage[0]!.input,usage[1]!.output+usage[2]!.output-manual[0]!-manual[1]!);
  assert.equal(usage[0]!.output,usage[1]!.input);
  assert.equal(usage[2]!.input,0);
  assert(usage[0]!.input>0 && usage[0]!.output>0);
  for(const [i,bytes] of received.entries()) {
    assert.equal(usage[i+3]!.input,bytes);
    assert.equal(usage[i+3]!.output,0);
  }
  return {usage,recoveredPerSite:await job.verify()};
}
