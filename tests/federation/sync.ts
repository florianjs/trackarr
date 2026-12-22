// Two independent Node processes use the production scheduler against the
// disposable PostgreSQL cluster. No Redis server or public endpoints required.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { createHash, randomUUID } from 'node:crypto';
import bencode from 'bencode';
import { eq } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/postgres-js';
import postgres from 'postgres';
import * as schema from '../../server/db/schema';
import { acquire, release, Overloaded, fence, LeaseExpired } from '../../server/federation/lease';
import { checkPartner, pull, type Exchange } from '../../server/federation/catalog';
import { changePolicy } from '../../server/federation/management';
import { parsePartners, type Partner } from '../../server/federation/protocol';
import { capacityReport, defaults } from '../../server/federation/capacity';
import { synchronize } from '../../server/federation/scheduler';
import { due } from './manual';

const url = process.env.DATABASE_URL || '';
assert.match(url,/^postgres:\/\/postgres:[a-f0-9]{48}@127\.0\.0\.1:\d+\/lab_a$/);
const sql = postgres(url.replace(/lab_a$/,'lab_sync'));
const site = drizzle(sql,{schema});
const {federationLinks:links, federationSources:sources, torrents} = schema;
const [b,c] = parsePartners('b.example@8.8.8.8@'+'ab'.repeat(32)+',c.example@8.8.8.8@'+'ac'.repeat(32));
const current = async (peer:Partner = b) => (await site.select().from(links).where(eq(links.id,peer.id)))[0]!;
const nowDue = async () => {
  await site.update(links).set({nextCheckAt:null,retryAt:null}).where(eq(links.id,b.id));
};
const expire = () => site.update(links).set({leaseUntil:new Date(0),nextCheckAt:null}).where(eq(links.id,b.id));
const items = Array.from({length:12},(_,i) => {
  const info = {name:'lease-'+i, length:3, private:1,'piece length':16,pieces:Buffer.alloc(20,i)};
  return { hash:createHash('sha1').update(bencode.encode(info)).digest('hex'),
    data:Buffer.from(bencode.encode({info})).toString('base64'), epoch:randomUUID() };
}).sort((x,y) => x.hash < y.hash ? -1 : 1);
const [first,second] = items;
const proof = () => ({epoch:'stable',expires:Date.now()+3600_000});
const installed = async () => (await site.select().from(sources)).length;
let visible = items.slice(0,1);
let downloads = 0;
let invalidations = 0;
const invalidate = () => invalidations++;
const send: Exchange = async (_,q) => {
  if (q.action === 'canary') return proof();
  if (q.action === 'list') {
    const epochs = q.check.map(hash=>visible.find(item=>item.hash===hash)?.epoch ?? null);
    const rows = q.inventory === 'audit' ? [] : visible.filter(item=>item.hash>q.after);
    return {hashes:rows.map(item=>item.hash), epochs,
      manifest:{after:q.after,count:rows.length,more:false,versions:rows.map(item=>item.epoch)},
      withdrawn:q.check.filter((_,i)=>epochs[i]===null)};
  }
  downloads++;
  return q.hashes.map(hash=>visible.find(item=>item.hash===hash));
};
async function run(transport: Exchange = send) {
  await due(site,b.id);
  await synchronize(site,b,await current(),transport,invalidate);
}
async function contender() {
  const proc = spawn(process.execPath,['--import','tsx','tests/federation/sync.ts','--contender'],{
    stdio:'inherit',env:{PATH:process.env.PATH,DATABASE_URL:url},
  });
  const [code] = await once(proc,'exit');
  assert.equal(code,0);
}

async function test() {
  await site.insert(schema.categories).values({id:'lab',name:'Lab',slug:'lab'});
  await site.insert(schema.settings).values({key:'warrant_canary',value:JSON.stringify({
    epoch:'lab',statement:'Lab',publishedAt:new Date().toISOString(),validDays:1,
  })});
  for (const peer of [b,c]) {
    assert.equal(await changePolicy(site,[peer],{action:'activate',id:peer.id,generation:null,
      exports:[],destination:'lab'}),false);
  }

  await Promise.all([contender(),contender()]);
  assert.equal((await current()).appliedPages,1);
  assert.equal((await current()).leaseToken,null);
  assert.equal(await installed(),1);
  // A new connection is unaware of the previous process's in-memory epoch.
  // Read its actual persisted identifier before repeating the same page.
  first.epoch = (await site.select().from(sources))[0].offerEpoch!;
  for (let i=0;i<10;i++) await run();
  assert.equal(downloads,0);
  assert.equal(await installed(),1);
  assert.equal((await site.select().from(torrents)).length,1);
  console.log('OK competing Node workers, ten duplicate inventory pages, one import without Redis');

  await site.update(links).set({cursor:'bad-cursor'}).where(eq(links.id,b.id));
  const before = (await current()).appliedPages;
  await run(async (_,q)=>q.action==='canary' ? proof() : assert.fail('invalid bookmark'));
  assert.equal((await current()).cursor,'');
  assert.equal((await current()).appliedPages,before);
  await run(async (_,q)=>q.action==='canary' ? proof() : {hashes:[],withdrawn:[first.hash],epochs:[]});
  assert.equal((await current()).failureKind,'invalid');
  assert.equal((await site.select().from(torrents))[0].isActive,true);
  assert.equal(invalidations,0);
  console.log('OK malformed bookmark and contradictory audit cannot remove a source');

  await nowDue();
  visible = items.slice(1);
  await run(async (peer,q)=>{
    if (q.action==='get') throw new Overloaded('120');
    return send(peer,q);
  });
  const busy = await current();
  assert.equal(busy.failureKind,'overload');
  assert(busy.retryAt && busy.retryAt.getTime() >= Date.now()+110_000);
  assert.equal(busy.cursor,'');
  assert.equal(busy.appliedPages,before);
  assert.equal(invalidations,1);
  assert.equal((await site.select().from(torrents))[0].isActive,false);
  const calls:string[] = [];
  await run(async (peer,q)=>{ calls.push(q.action); return send(peer,q); });
  assert.deepEqual(calls,['canary']);
  assert.equal((await current()).failureKind,'overload');
  await synchronize(site,c,await current(c),async (_,q)=>q.action==='canary' ? proof() :
    {hashes:[],withdrawn:[],epochs:[],manifest:{after:'',count:0,more:false,versions:[]}},invalidate);
  assert.equal((await current(c)).appliedPages,1);
  console.log('OK withdrawals applied before overload, next download delayed, canary and other link continue');

  await nowDue();
  const old = await acquire(site,await current());
  assert(old);
  assert.equal(await acquire(site,await current()),null);
  const processed = await pull(site,b,old,async (peer,q)=>{
    const data = await send(peer,q);
    if (q.action==='get') {
      await expire();
      const replacement = await acquire(site,await current());
      assert(replacement);
      await release(site,old,'transfer');
      assert.equal((await current()).leaseToken,replacement.leaseToken);
      await release(site,replacement);
    }
    return data;
  },invalidate);
  assert.equal(processed,false);
  assert.equal(await installed(),1);
  assert.equal((await current()).cursor,'');
  await nowDue();
  const late = await acquire(site,await current());
  assert(late);
  await assert.rejects(site.transaction(async tx=>{
    await tx.update(links).set({leaseUntil:new Date(0),cursor:second.hash}).where(eq(links.id,b.id));
    await fence(tx,late);
  }),LeaseExpired);
  assert.equal((await current()).cursor,'');
  assert.equal(await checkPartner(site,b,late,async ()=>{
    await expire();
    return {valid:false};
  }),false);
  assert.equal((await current()).state,'active');
  console.log('OK expired worker cannot commit, quarantine, report failure or release its successor');

  await nowDue();
  await run();
  const saved = await current();
  assert.equal(saved.cursor,visible[7].hash);
  assert.equal(saved.failureKind,null);
  assert.equal(saved.retryAt,null);
  assert.equal(await installed(),9);
  assert(saved.inventoryPage);
  await sql`update federation_links set inventory_page=jsonb_set(inventory_page,'{expires}','1') where id=${b.id}`;
  let renewed = false;
  await run(async (peer,q)=>{
    if (q.action!=='list') return send(peer,q);
    assert.equal(q.inventory,'page');
    assert.equal(q.after,saved.cursor);
    renewed = true;
    // The audit alone would hide every listing. The truncated manifest must
    // cause the entire response to fail before any withdrawal is applied.
    return {hashes:[],withdrawn:q.check,epochs:q.check.map(()=>null),
      manifest:{after:q.after,count:3,more:false,versions:[]}};
  });
  assert(renewed);
  assert.equal((await current()).failureKind,'invalid');
  assert.equal((await current()).cursor,saved.cursor);
  assert.equal(invalidations,1);
  assert.equal((await site.select().from(torrents).where(eq(torrents.isActive,true))).length,8);
  console.log('OK expired manifest refetched at the durable cursor, truncated response caused no withdrawals');
  // A prolonged outage needs an explicit canary resume, with its old cursor.
  await run(async () => ({valid:false}));
  const stopped = await current();
  assert.equal(stopped.state,'quarantined');
  assert.equal(stopped.inventoryPage,null);
  assert.equal(stopped.cursor,saved.cursor);
  assert.equal(await acquire(site,stopped),null);
  const remote = proof();
  assert.equal(await changePolicy(site,[b],{
    action:'resume',id:b.id,generation:stopped.generation,exports:[],destination:'lab',
  },{remoteEpoch:remote.epoch,canaryUntil:new Date(Date.now()+90_000)}),false);
  assert.equal((await current()).cursor,saved.cursor);
  assert.equal((await current()).appliedPages,saved.appliedPages);
  await run(async (_,q)=> {
    if (q.action==='canary') return proof();
    throw new Error('simulated outage');
  });
  assert.equal((await current()).cursor,saved.cursor);
  assert.equal((await current()).failureKind,'transfer');
  await nowDue();
  let resumed = '';
  await run(async (peer,q)=>{
    if (q.action==='list') resumed=q.after;
    return send(peer,q);
  });
  assert.equal(resumed,saved.cursor);
  assert.equal(await installed(),12);
  assert.equal((await current()).cursor,'');
  assert.equal((await current()).failureCount,0);
  console.log('OK outage and recovery at the last durable cursor, all remaining imports staged once');

  const used=await capacityReport(site);
  assert(used && used.used>0);
  const bytes=await site.select({data:torrents.torrentData}).from(torrents);
  assert.equal(used.used,bytes.reduce((n,row)=>n+row.data!.length,0));
  const stop=await capacityReport(site,{policy:{...defaults,input:0},revision:used.revision});
  assert(stop);
  visible=items;
  const priorDownloads=downloads;
  await run();
  assert.equal(downloads,priorDownloads);
  assert.equal((await current()).failureKind,'overload');
  const audit:string[]=[];
  visible=items.slice(2);
  await run(async(peer,q)=>{audit.push(q.action);return send(peer,q);});
  assert.deepEqual(audit,['canary','list']);
  assert.equal((await site.select().from(torrents).where(eq(torrents.infoHash,second.hash)))[0]?.isActive,false);
  assert.equal((await capacityReport(site))?.used,used.used);
  assert.equal((await current()).failureKind,'overload');
  console.log('OK zero input budget blocks downloads, canary and withdrawals continue during backoff');
  await site.delete(torrents).where(eq(torrents.infoHash,second.hash));
  assert((await capacityReport(site))!.used<used.used);
}
try {
  if (process.argv.includes('--contender')) await synchronize(site,b,await current(),send,invalidate);
  else await test();
} finally { await sql.end(); }
