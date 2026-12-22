import assert from 'node:assert/strict';
import { execFileSync, type ChildProcess } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { cpus } from 'node:os';
import { setTimeout as sleep } from 'node:timers/promises';
import { eq } from 'drizzle-orm';
import { categories, federationLinks, federationSources, settings, torrents, users } from '../../../server/db/schema';
import { changePolicy } from '../../../server/federation/management';
import { INTERVAL, type Partner, type Query } from '../../../server/federation/protocol';
import { synchronize } from '../../../server/federation/scheduler';
import { exchange } from '../../../server/federation/transport';
import { checkPartner, due, pull } from '../manual';
import { secret } from '../v1/cluster';
import { launch, relay, shutdown, site, type Site, type Name, type databaseFor } from './services';
import { cadence, corpus, measure, operations, sample, sha256, snapshot, summary } from './metrics';
import { prepareRecovery, type Recovery } from './rebuild';
import { localComparisons, localPlan } from './local';
import { driver, reconcile } from './traffic';
import { remoteDriver } from './remote';
import { checkHosts, splitLab } from './split';
import { batchComparisons, batchSchedule, prefillSchedule, remoteComparisons, remotePlan } from './handler';
import { batchPlan, leadMs, warmupPlan } from './warmup';
import { comparisons, plan, rates, recoveryBatches, standard, swarms, timingPlan, type Timing, type Window } from './workload';

const load = process.argv[2]==='--load';
const quick = process.argv[load?3:2]==='--quick';
const pressure=load && quick && process.argv[4]==='--pressure';
const asymmetric=load && quick && process.argv[4]==='--asymmetric';
const timed = load && process.argv[3]==='--timing';
const local=load && process.argv[3]==='--local-trace';
const remote = load && process.argv[3]==='--generators';
const separated=remote && process.argv[6]==='--trackers';
if(separated) checkHosts([process.argv[4]!,process.argv[5]!,process.argv[7]!]);
const shifted=remote && process.argv[6]==='--shift';
const batched=remote && process.argv[6]==='--batches';
const warmup=batched || (remote && process.argv[6]==='--warmup');
const prefill=batched ? batchPlan : warmup ? warmupPlan : undefined;
assert.equal(process.argv.length,2+Number(load)+Number(quick)+Number(pressure||asymmetric)+Number(timed||local)+3*Number(remote)+Number(shifted||warmup)+2*Number(separated));
const split=separated ? splitLab(process.argv[7]!) : undefined;
const schedule:Timing[]=local ? localPlan.map(p=>p.timing) : batched ? batchSchedule : warmup ? prefillSchedule : remote ? remotePlan : timed ? timingPlan : plan.slice(0,quick?4:plan.length)
  .map(rebuilding=>({...standard,recoveryAt:rebuilding?0:null}));
const waves = load ? schedule.length : quick ? 2 : 6;
const root = 'e2e-results/federation/'+(split?'http-split':local?'http-local':batched?'http-batches':warmup?'http-warmup':remote?'http-vps':timed?'http-timing':load?'http-load':'partition');
mkdirSync(root,{recursive:true});
const out = mkdtempSync(root+(quick ? '/quick-' : '/run-'));
const input = JSON.stringify(corpus(waves))+'\n';
writeFileSync(out+'/manifest.json',input);
const digest = sha256(input);
console.log('Partition lab',out,'manifest SHA-256',digest);

const ab = secret(), ac = secret();
const a = site('a','b.example@192.0.2.2@'+ab+',c.example@192.0.2.3@'+ac);
const b = site('b','a.example@192.0.2.1@'+ab);
const c = site('c','a.example@192.0.2.1@'+ac);
const sites = [a,b,c];
const children:ChildProcess[] = [];
const extra:ReturnType<typeof databaseFor>[]=[];
const windows:Window[]=[];
const path = (from:Site,to:Site) => {
  const peer = from.peers.find(p=>p.host===to.name+'.example')!;
  const current = async () => (await from.db.select().from(federationLinks).where(eq(federationLinks.id,peer.id)))[0]!;
  return {from,to,peer,current};
};
const toB = path(a,b);
const paths = [toB,path(b,a),path(a,c),path(c,a)];
type Route = typeof toB;

async function publish(target:Site,wave:number,categoryId:string=target.name) {
  const {hash,info,bytes} = sample(target.name,wave);
  await target.db.insert(torrents).values({id:info.name,name:info.name,uploaderId:'owner',
    size:info.length,infoHash:hash,torrentData:bytes,isApproved:true,categoryId});
}

async function setup() {
  for (const target of sites) {
    await target.db.insert(categories).values({id:target.name,name:'Pilot',slug:'pilot'});
    await target.db.insert(users).values([
      {id:'owner',username:'owner',passkey:target.owner,isAdmin:true},
      {id:'reader',username:'reader',passkey:target.passkey,apiKey:target.apiKey},
    ]);
    await target.db.insert(settings).values({key:'warrant_canary',value:JSON.stringify({
      epoch:randomUUID(),statement:'Lab '+target.name,publishedAt:new Date().toISOString(),validDays:1,
    })});
    if(load) {
      await target.db.insert(categories).values({id:'local',name:'Local',slug:'local'});
      for(let i=0;i<swarms;i++) await publish(target,100+i,'local');
    }
  }
  for (const {from,to,peer} of paths) {
    assert.equal(await changePolicy(from.db,from.peers,{action:'activate',id:peer.id,generation:null,
      exports:to===c ? [] : [from.name],destination:from===c ? null : from.name}),false);
  }
}

// Compare every received object and its provenance with the external manifest.
// Do not let a successful canary or an old row stand in for a new transfer.
async function verify(wave:number,blocked:boolean) {
  for (const target of sites) {
    const rows = (await target.db.select().from(torrents)).filter(t=>!load || t.categoryId===target.name);
    const sources = (await target.db.select().from(federationSources))
      .filter(s=>!load || paths.some(r=>r.from===target && r.peer.id===s.linkId));
    let imported = 0;
    for (const route of paths.filter(r=>r.from===target && target!==c)) {
      for (let i=0;i<=wave;i++) {
        const {hash,bytes} = sample(route.to.name,i);
        const row = rows.find(item=>item.infoHash===hash);
        if (blocked && route===toB && i===wave) {
          assert(!row,'Blocked publication escaped');
          continue;
        }
        assert(row && row.uploaderId===null && !row.isApproved && row.categoryId===target.name &&
          row.torrentData && bytes.equals(row.torrentData),'Missing or incorrect proposal '+target.name+' from '+route.to.name+' wave '+i);
        assert(sources.some(s=>s.torrentId===row.id && s.linkId===route.peer.id && s.available));
        imported++;
      }
    }
    assert.equal(sources.length,imported);
    assert.equal(rows.length,wave+1+imported);
  }
}

async function scenario(ports:Map<Site,number>,announce:string,bridge:Awaited<ReturnType<typeof relay>>,
  trackers:Map<Name,string>,job:Recovery|null,journals:Map<Name,()=>Promise<unknown>>) {
  const send = (route:Route) => (peer:Partner,query:Query) => {
    assert.equal(peer.id,route.peer.id);
    return exchange({...peer,address:'127.0.0.1'},query,route===toB ? bridge.port : ports.get(route.to)!)
      .catch((cause:unknown)=>{ throw new Error(route.from.name+'->'+route.to.name+' '+query.action,{cause}); });
  };
  const sync = async (route:Route) => {
    await due(route.from.db,route.peer.id);
    await synchronize(route.from.db,route.peer,await route.current(),send(route),()=>{});
  };
  const checkInitialLinks = async () => {
    for (const route of paths) {
      assert(await checkPartner(route.from.db,route.peer,await route.current(),send(route)));
    }
  };
  const results = [];
  let next = 0;
  for (let wave=0; wave<waves; wave++) {
    // Respect the actual inbound Redis windows, even when bypassing the
    // scheduler timer. A short packet loss must not simulate canary withdrawal.
    // Warmup already waits leadMs before any catalogue request. Adding it
    // after the full cooldown risks exceeding 3 * INTERVAL across a cut.
    await sleep(Math.max(0,next-performance.now()-(warmup ? leadMs : 0)));
    if(shifted && wave===waves/2) await sleep(7000);
    const blocked = wave%2===1;
    if(!job) await Promise.all(sites.map(s=>publish(s,wave)));
    if (!wave && !warmup) await checkInitialLinks();
    const before = await toB.current();
    const budgets=await job?.budgets();
    const timing=schedule[wave]!;
    const client=remote ? await remoteDriver(sites,trackers,timing,process.argv.slice(4,6),journals,
      prefill?.[wave],separated)
      : job ? await driver(sites,trackers,timing,local?localPlan[wave]!.layout:undefined,journals) : null;
    try {
      // Start the first clearance with the first transfer. Checking before
      // warmup would age it by another 28 s across the following A->B cut.
      if (!wave && warmup) await checkInitialLinks();
      const publishing=Date.now();
      if(warmup) assert(performance.now()>=next,'Catalogue cooldown not complete');
      if(job) await Promise.all(sites.map(s=>publish(s,wave)));
      const counts = bridge.counts();
      bridge.partition(blocked);
      const start = performance.now();
      const transfer = async (route:Route) => {
        if (!wave) {
          if (route.from!==c) assert(await pull(route.from.db,route.peer,await route.current(),send(route)));
        } else await sync(route);
        return Math.round(performance.now()-start);
      };
      const waitForCut = async () => {
        if (blocked) {
          for (let i=0;bridge.counts().dropped===counts.dropped;i++) {
            assert(i<200,'Missing TCP connection to partition');
            await sleep(10);
          }
        }
      };
      const ready = waitForCut();
      const others = ready.then(()=>Promise.all(paths.slice(1).map(transfer)));
      // Two concurrent GETs can each request the entire shared input bucket.
      // Serialize the healthy bulk transfers. A stalled canary has no such
      // reservation and must overlap the complete control workload.
      const requestB = blocked ? transfer(toB) : others.then(()=>transfer(toB));
      const measureWindow = async () => {
        if(!job || !client || !budgets) return measure(a,ports.get(a)!,announce);
        const rebuilding=timing.recoveryAt!==null;
        const rebuild=async ()=>{
          if(timing.recoveryAt===null) return null;
          const due=client.start+timing.recoveryAt*1000;
          while(Date.now()<due) await sleep(due-Date.now());
          const result=await job.rebuild(pressure,asymmetric);
          assert(result.started>=due && result.started<due+1000,'Recovery missed its scheduled second');
          return result;
        };
        const reconstruction=rebuild();
        const checkOverlap=async()=>{
          if(!blocked || !split) return;
          assert('finished' in client && client.finished);
          await Promise.all([client.finished,reconstruction,others]);
          assert((await toB.current()).leaseToken,'Slow route finished before distributed workload');
          await verify(wave,true);
          return Date.now();
        };
        const [{traffic,stats},recovery,verifiedAt]=await Promise.all([client.read(),reconstruction,checkOverlap()]);
        if(recovery && (remote || local)) {
          assert(traffic.range);
          assert(traffic.range.first<=recovery.started && traffic.range.last>=recovery.batches.at(-1)!.at);
        }
        assert(publishing>=traffic.start && publishing<traffic.end);
        await others;
        if(!blocked) await requestB;
        const accounting=await reconcile(job,budgets,traffic,recovery);
        windows.push({blocked,rebuilding,traffic});
        writeFileSync(out+'/http-'+wave+'.json',JSON.stringify({
          blocked,rebuilding,timing,publishing,traffic,recovery,stats,verifiedAt,...accounting,
        })+'\n');
        return {readings:{announce:traffic.sites[0]!.latency,web:[],sql:[]},
          durationMs:traffic.end-traffic.start,siteStats:stats,rebuilding,timing,...accounting};
      };
      const observe = async () => {
        await ready;
        const readings=await measureWindow();
        if (blocked && !split) {
          await others;
          assert((await toB.current()).leaseToken,'Slow route finished before local workload');
          await verify(wave,true);
        }
        return readings;
      };
      const [abMs,measurement,otherMs] = await Promise.all([requestB,observe(),others]);
      next = start+INTERVAL/2+500+Math.max(...otherMs,blocked ? 0 : abMs);
      const after = await toB.current();
      assert.equal(after.state,'active');
      assert.equal(after.leaseToken,null);
      if (blocked) {
        assert(abMs>=11_500 && abMs>Math.max(...otherMs),'Expected a real transport timeout');
        assert.deepEqual(bridge.counts(),{forwarded:counts.forwarded,dropped:counts.dropped+1});
        assert.equal(after.failureKind,'canary');
        assert.equal(after.failureCount,1);
        assert.equal(after.appliedPages,before.appliedPages);
        assert.equal(after.cursor,before.cursor);
        assert.equal(after.remoteEpoch,before.remoteEpoch);
      } else {
        assert.equal(after.failureCount,0);
        assert.equal(after.appliedPages,before.appliedPages+1);
        assert(bridge.counts().forwarded>counts.forwarded);
      }
      for (const route of paths.slice(1)) {
        const row = await route.current();
        assert(row.state==='active' && !row.failureCount && !row.leaseToken);
      }
      await verify(wave,blocked);
      const phase = blocked ? 'partition' : 'baseline';
      const resources = await snapshot(a,children,separated);
      const waveResult = {phase,wave,abMs,baMs:otherMs[0],acMs:otherMs[1],...measurement,...resources};
      results.push(waveResult);
      writeFileSync(out+'/wave-'+wave+'.json',JSON.stringify(waveResult)+'\n');
      console.log('OK',wave,phase,'A->B',abMs,'B->A',otherMs[0],'A->C',otherMs[1],'ms, verified local samples',measurement.readings.announce.length);
    } finally { await client?.close(); }
  }
  bridge.partition(false);
  const started = performance.now();
  await sync(toB);
  const recovered = await toB.current();
  assert(recovered.state==='active' && !recovered.failureCount && !recovered.leaseToken);
  await verify(waves-1,false);
  const recoveryMs = Math.round(performance.now()-started);
  console.log('OK catch-up after restoring A->B with no duplicates',recoveryMs,'ms');
  return {results,recoveryMs};
}

const started = performance.now();
try {
  const {ports,announce,trackers,journals} = await launch(sites,children,load,remote||local,split);
  const bridge = await relay(ports.get(b)!);
  try {
    await setup();
    const job=load ? await prepareRecovery(a,b,c,schedule.filter(t=>t.recoveryAt!==null).length,extra) : null;
    const {results,recoveryMs} = await scenario(ports,announce,bridge,trackers,job,journals);
    const measured=load ? ['announce'] as const : operations;
    const percentiles = ['baseline','partition'].flatMap(phase=>measured.map(operation=>({
      phase,operation,...summary(results.filter(r=>r.phase===phase).flatMap(r=>r.readings[operation])),
    })));
    const [postgres] = await a.sql`show server_version`;
    const pairs=batched ? batchComparisons(windows) : undefined;
    const distributed=pairs?.batched ?? (remote ? remoteComparisons(windows,warmup) : undefined);
    const layouts=local ? localComparisons(windows) : undefined;
    const comparison=layouts ? layouts.flatMap(l=>l.client.map(row=>({...row,layout:l.layout}))) : distributed ? distributed.client : load ? comparisons(windows,timed) : undefined;
    const report = {mode:split?'split':local?'local-trace':asymmetric?'asymmetric':pressure?'pressure':batched?'batches':warmup?'warmup':remote?'vps':timed?'timing':quick?'quick':'full',manifestSHA256:digest,
      split:split?.metadata,
      warmupPlan:prefill,staggered:pairs?.staggered,
      handlerComparisonUs:layouts ? layouts.flatMap(l=>l.handler.map(row=>({...row,layout:l.layout}))) : distributed?.handler,
      midpointPauseMs:remote ? (shifted?7000:0) : undefined,
      cadence:load?{rates,seconds:schedule[0]!.duration,swarms,recoveryBatches}:cadence,percentiles,recoveryMs,comparison,
      elapsedMs:Math.round(performance.now()-started),connections:bridge.counts(),
      environment:{platform:process.platform,arch:process.arch,cpu:cpus()[0]?.model,cores:cpus().length,
        node:process.version,postgres:postgres?.server_version,redis:'7-alpine',
        rust:split?.metadata.rust??execFileSync('rustc',['--version'],{encoding:'utf8'}).trim(),tracker:remote||local?'announce-timing':load?'release':'debug'},
      waves:results.map(({readings,...rest})=>({...rest,stats:measured.map(operation=>({
        operation,...summary(readings[operation]),
      }))})),
    };
    writeFileSync(out+'/report.json',JSON.stringify(report,null,2)+'\n');
    if(comparison) {
      const table=(rows:ReturnType<typeof comparisons>)=>console.table(rows.map(row=>{
        const {name,blocked,timing,delta95,delta99,noisy,over}=row;
        const layout='layout' in row?{layout:row.layout}:{};
        return {...layout,name,blocked,...timing,delta95,delta99,noisy,over};
      }));
      table(comparison);
      if(report.handlerComparisonUs) table(report.handlerComparisonUs);
      const checks=[...comparison,...(report.handlerComparisonUs??[]),...(pairs?.staggered.client??[]),...(pairs?.staggered.handler??[])];
      if(!quick && checks.some(r=>r.noisy || r.over)) process.exitCode=1;
    } else console.table(percentiles);
  } finally { await bridge.close(); }
} finally {
  try { await split?.close(); }
  finally { await Promise.all([shutdown(children,sites),...extra.map(s=>s.sql.end())]); }
}
