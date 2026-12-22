import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { once } from 'node:events';
import { createInterface } from 'node:readline';
import { setTimeout as sleep } from 'node:timers/promises';
import { stop } from '../v1/cluster';
import { sample } from './metrics';
import { checkTraffic, swarms, type Timing } from './workload';
import type { Site, Name } from './services';
import { coldTorrents } from './services';
import { leadMs, warmupOffsets, warmupStats, type Warmup } from './warmup';
import { checkHandlers, serverPeriods, type RemoteSamples } from './handler';
import { readSummary } from './reads';
import { estimateClock, nodeImage } from './split';

let bundle:string;
const quote=(s:string)=>"'"+s.replaceAll("'","'\\''")+"'";

function worker(host:string,docker:boolean,sites:Site[],trackers:Map<Name,string>,timing:Timing,split:boolean) {
  bundle??=execFileSync('./node_modules/.bin/esbuild',['tests/federation/partition/remote-driver.ts',
    '--platform=node','--bundle','--format=esm','--minify'],{encoding:'utf8'});
  const args=['-T','-o','BatchMode=yes','-o','ForwardAgent=no','-o','ExitOnForwardFailure=yes',
    '-o','ConnectTimeout=10','-o','ServerAliveInterval=10','-o','ServerAliveCountMax=3'];
  const targets=sites.map(({name,passkey})=>{
    const url=new URL(trackers.get(name)!);
    assert(url.hostname==='127.0.0.1' && url.port);
    const socket='/tmp/trackarr-'+randomBytes(16).toString('hex')+'-'+name+'.sock';
    args.push('-R',socket+':127.0.0.1:'+url.port);
    return {socket,name,reader:passkey};
  });
  const sockets=targets.map(t=>t.socket);
  const mounts=sockets.map(path=>'--mount type=bind,src='+path+',dst='+path+',readonly').join(' ');
  const container=docker ? 'docker run --rm -i --pull=never --read-only --network none --cap-drop ALL '+
    '--security-opt no-new-privileges --pids-limit 64 --memory 256m --cpus 1 --user "$(id -u):$(id -g)" '+
    mounts+' '+(split?nodeImage:'node:26-alpine')+' ' : '';
  const cleanup=sockets.map(socket=>'unlink '+socket).join('; ');
  const checks=sockets.map(socket=>'test -S '+socket+' && test "$(stat -c %a '+socket+')" = 600 || exit 1').join('; ');
  const command="set -eu; trap '"+cleanup+"' EXIT; "+checks+'; timeout 45s '+container+
    'node --input-type=module -e '+quote(bundle);
  const child=spawn('ssh',[...args,host,command],{stdio:['pipe','pipe','inherit']});
  const done=once(child,'exit');
  const lines=createInterface({input:child.stdout})[Symbol.asyncIterator]();
  child.stdin.on('error',()=>{}); // A rejected forward also closes stdin. Check stdout and exit below.
  child.stdin.write(JSON.stringify({timing,sites:targets})+'\n');
  let clock:ReturnType<typeof estimateClock>|undefined;
  return {
    async ready() {
      assert.equal((await lines.next()).value,'READY','SSH driver startup for '+sites[0]!.name);
      if(split) {
        const probes=[];
        for(let i=0;i<5;i++) {
          const sent=Date.now();
          child.stdin.write('CLOCK\n');
          const remote=Number((await lines.next()).value);
          probes.push({sent,remote,received:Date.now()});
        }
        clock=estimateClock(probes);
      }
    },
    go(start:number) { child.stdin.end(start+(clock?' '+clock.offsetMs:'')+'\n'); },
    async complete() { assert.equal((await lines.next()).value,'COMPLETE','Missing generator completion'); },
    async read(start:number) {
      const result=await lines.next();
      assert.equal((await done)[0],0,'SSH generator or socket cleanup failed for '+sites.map(s=>s.name).join(','));
      assert(!result.done);
      const data:{version:string;start:number;sites:(RemoteSamples & {reads:number[][];socketWaitMs:number[]})[]}=JSON.parse(result.value);
      assert.equal(data.start,start);
      assert.deepEqual(data.sites.map(s=>s.name),targets.map(t=>t.name));
      return {...data,clock};
    },
    close:()=>stop(child),
  };
}

export async function remoteDriver(sites:Site[],trackers:Map<Name,string>,timing:Timing,hosts:string[],
  journals:Map<Name,()=>Promise<unknown>>,warmup?:Warmup,split=false) {
  assert.equal(new Set(hosts).size,2);
  assert(hosts.length===2 && hosts.every(host=>/^[a-zA-Z0-9][a-zA-Z0-9._-]*$/.test(host)));
  if(warmup) await coldTorrents(sites);
  const base=Date.now()+250;
  const offsets=warmup && warmupOffsets(warmup);
  const stamps=new Map<Name,number[]>();
  // Never send the owner's key to a generator.
  for(const {name} of sites) stamps.set(name,[]);
  async function seed({name,owner}:Site,i:number) {
    const hash=sample(name,100+i).hash.replace(/../g,b=>'%'+b);
    const res=await fetch(trackers.get(name)+'?info_hash='+hash+'&compact=1&passkey='+owner+
      '&peer_id=-TR4000-000000000001&port=6881&left=0',{redirect:'error',signal:AbortSignal.timeout(3000)});
    await res.arrayBuffer();
    assert(res.ok && res.headers.has('x-lab-timing'));
    if(warmup) {
      const fields=res.headers.get('x-lab-timing')!.split(' ').map(Number);
      assert(fields.length===7 && (fields[6]!&2),'Torrent cache was not cold');
      stamps.get(name)![i]=fields[0]!;
    }
  }
  if(offsets) {
    await Promise.all(offsets.map(async (offset,i)=>{
      while(Date.now()<base+offset) await sleep(base+offset-Date.now());
      await Promise.all(sites.map(site=>seed(site,i)));
    }));
    await sleep(Math.max(0,base+leadMs-5000-Date.now()));
  } else {
    for(const site of sites) await Promise.all(Array.from({length:swarms},(_,i)=>seed(site,i)));
  }
  const workers:ReturnType<typeof worker>[]=[];
  const close=()=>Promise.all(workers.map(w=>w.close()));
  try {
    workers.push(worker(hosts[0]!,false,sites.filter(s=>s.name!=='b'),trackers,timing,split));
    workers.push(worker(hosts[1]!,true,sites.filter(s=>s.name==='b'),trackers,timing,split));
    await Promise.all(workers.map(w=>w.ready()));
    const start=warmup ? base+leadMs : Date.now()+1500;
    if(warmup) {
      assert(start-Date.now()>500,'SSH startup missed scheduled warmup');
      await sleep(Math.max(0,start-Date.now()-1500));
    }
    for(const w of workers) w.go(start);
    while(Date.now()<start) await sleep(start-Date.now());
    const finished=split ? Promise.all(workers.map(w=>w.complete())).then(()=>Date.now()) : undefined;
    return {
      start,close,finished,
      async read() {
        await finished;
        const results=await Promise.all(workers.map(w=>w.read(start)));
        const samples=results.flatMap(r=>r.sites).sort((a,b)=>a.name.localeCompare(b.name));
        const traffic={start,end:start+timing.duration*1000,sites:samples,completedAt:await finished,
          generators:results.map(r=>({version:r.version,sites:r.sites.map(s=>s.name),clock:r.clock}))};
        const stats=checkTraffic(traffic,timing);
        const range=checkHandlers(traffic);
        for(const sample of samples) {
          assert.equal(sample.socketWaitMs.length,sample.latency.length);
          assert(sample.socketWaitMs.every((v,i)=>Number.isFinite(v) && v>=0 && v<=sample.latency[i]!));
        }
        const periods=serverPeriods(samples,start,timing.duration);
        const reads=await Promise.all(samples.map(async sample=>
          readSummary(sample,await journals.get(sample.name)!())));
        const prefill=warmup && samples.map((s,i)=>warmupStats(s,reads[i]!,start,stamps.get(s.name)!,warmup));
        return {traffic:{...traffic,range,periods,reads,prefill},stats};
      },
    };
  } catch(error) {
    await close();
    throw error;
  }
}
