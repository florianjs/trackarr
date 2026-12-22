import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { createInterface } from 'node:readline';
import { stop } from '../v1/cluster';
import { checkTraffic, type Traffic, type Timing } from './workload';
import type { Name, Site } from './services';
import type { Recovery } from './rebuild';

export async function driver(sites:Site[],trackers:Map<Name,string>,timing:Timing) {
  const child=spawn(process.execPath,['--import','tsx','tests/federation/partition/driver.ts'],{
    stdio:['pipe','pipe','inherit'],env:{PATH:process.env.PATH},
  });
  const done=once(child,'exit');
  const lines=createInterface({input:child.stdout})[Symbol.asyncIterator]();
  try {
    child.stdin.end(JSON.stringify({timing,sites:sites.map(s=>({
      name:s.name,announce:trackers.get(s.name),owner:s.owner,reader:s.passkey,
    }))})+'\n');
    const start=Number((await lines.next()).value);
    assert(Number.isSafeInteger(start) && start>0);
    return {
      start,
      async read() {
        const line=await lines.next();
        assert.equal((await done)[0],0,'HTTP driver failed');
        assert(!line.done);
        const traffic:Traffic=JSON.parse(line.value);
        assert.equal(traffic.start,start);
        const stats=checkTraffic(traffic,timing);
        return {traffic,stats};
      },
      close:()=>stop(child),
    };
  } catch(error) {
    await stop(child);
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
