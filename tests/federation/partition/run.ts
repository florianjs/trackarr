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
import { launch, relay, shutdown, site, type Site } from './services';
import { cadence, corpus, measure, operations, sample, sha256, snapshot, summary } from './metrics';

const quick = process.argv[2]==='--quick';
assert.equal(process.argv.length,quick ? 3 : 2);
const waves = quick ? 2 : 6;
const root = 'e2e-results/federation/partition';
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
const path = (from:Site,to:Site) => {
  const peer = from.peers.find(p=>p.host===to.name+'.example')!;
  const current = async () => (await from.db.select().from(federationLinks).where(eq(federationLinks.id,peer.id)))[0]!;
  return {from,to,peer,current};
};
const toB = path(a,b);
const paths = [toB,path(b,a),path(a,c),path(c,a)];
type Route = typeof toB;

async function publish(target:Site,wave:number) {
  const {hash,info,bytes} = sample(target.name,wave);
  await target.db.insert(torrents).values({id:info.name,name:info.name,uploaderId:'owner',
    size:info.length,infoHash:hash,torrentData:bytes,isApproved:true,categoryId:target.name});
}

async function setup() {
  for (const target of sites) {
    await target.db.insert(categories).values({id:target.name,name:'Pilot',slug:'pilot'});
    await target.db.insert(users).values([
      {id:'owner',username:'owner',passkey:secret().slice(0,32),isAdmin:true},
      {id:'reader',username:'reader',passkey:target.passkey,apiKey:target.apiKey},
    ]);
    await target.db.insert(settings).values({key:'warrant_canary',value:JSON.stringify({
      epoch:randomUUID(),statement:'Lab '+target.name,publishedAt:new Date().toISOString(),validDays:1,
    })});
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
    const rows = await target.db.select().from(torrents);
    const sources = await target.db.select().from(federationSources);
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

async function scenario(ports:Map<Site,number>,announce:string,bridge:Awaited<ReturnType<typeof relay>>) {
  const send = (route:Route) => (peer:Partner,query:Query) => {
    assert.equal(peer.id,route.peer.id);
    return exchange({...peer,address:'127.0.0.1'},query,route===toB ? bridge.port : ports.get(route.to)!)
      .catch((cause:unknown)=>{ throw new Error(route.from.name+'->'+route.to.name+' '+query.action,{cause}); });
  };
  const sync = async (route:Route) => {
    await due(route.from.db,route.peer.id);
    await synchronize(route.from.db,route.peer,await route.current(),send(route),()=>{});
  };
  const results = [];
  let next = 0;
  for (let wave=0; wave<waves; wave++) {
    // Respect the actual inbound Redis windows, even when bypassing the
    // scheduler timer. A short packet loss must not simulate canary withdrawal.
    await sleep(Math.max(0,next-performance.now()));
    const blocked = wave%2===1;
    await Promise.all(sites.map(s=>publish(s,wave)));
    if (!wave) {
      for (const route of paths) {
        assert(await checkPartner(route.from.db,route.peer,await route.current(),send(route)));
      }
    }
    const before = await toB.current();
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
    const observe = async () => {
      await ready;
      const measurement = await measure(a,ports.get(a)!,announce);
      if (blocked) {
        await others;
        assert((await toB.current()).leaseToken,'Slow route finished before local workload');
        await verify(wave,true);
      }
      return measurement;
    };
    // Two concurrent GETs can each request the entire shared input bucket.
    // Serialize the healthy bulk transfers. A stalled canary has no such
    // reservation and must overlap the complete control workload.
    const requestB = blocked ? transfer(toB) : others.then(()=>transfer(toB));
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
    const resources = await snapshot(a,children);
    const waveResult = {phase,wave,abMs,baMs:otherMs[0],acMs:otherMs[1],...measurement,...resources};
    results.push(waveResult);
    writeFileSync(out+'/wave-'+wave+'.json',JSON.stringify(waveResult)+'\n');
    console.log('OK',wave,phase,'A->B',abMs,'B->A',otherMs[0],'A->C',otherMs[1],'ms, verified local samples',measurement.readings.announce.length);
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
  const {ports,announce} = await launch(sites,children);
  const bridge = await relay(ports.get(b)!);
  try {
    await setup();
    const {results,recoveryMs} = await scenario(ports,announce,bridge);
    const percentiles = ['baseline','partition'].flatMap(phase=>operations.map(operation=>({
      phase,operation,...summary(results.filter(r=>r.phase===phase).flatMap(r=>r.readings[operation])),
    })));
    const [postgres] = await a.sql`show server_version`;
    const report = {mode:quick?'quick':'full',manifestSHA256:digest,cadence,percentiles,recoveryMs,
      elapsedMs:Math.round(performance.now()-started),connections:bridge.counts(),
      environment:{platform:process.platform,arch:process.arch,cpu:cpus()[0]?.model,cores:cpus().length,
        node:process.version,postgres:postgres?.server_version,redis:'7-alpine',
        rust:execFileSync('rustc',['--version'],{encoding:'utf8'}).trim(),tracker:'debug'},
      waves:results.map(({readings,...rest})=>({...rest,stats:operations.map(operation=>({
        operation,...summary(readings[operation]),
      }))})),
    };
    writeFileSync(out+'/report.json',JSON.stringify(report,null,2)+'\n');
    console.table(percentiles);
  } finally { await bridge.close(); }
} finally { await shutdown(children,sites); }
