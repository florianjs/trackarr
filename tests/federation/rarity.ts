import assert from 'node:assert/strict';
import { drizzle } from 'drizzle-orm/postgres-js';
import { eq } from 'drizzle-orm';
import postgres from 'postgres';
import * as schema from '../../server/db/schema';
import { changeWatch, collectSources, memberCalls, watchPage, type WatchFeed } from '../../server/utils/sourceWatch';
import { HOUR } from '../../shared/utils/sourceWatch';
import { quarantine } from '../../server/federation/canary';

const url = process.env.DATABASE_URL || '';
assert.match(url, /^postgres:\/\/postgres:[a-f0-9]{48}@127\.0\.0\.1:\d+\/lab_a$/);
const connection = postgres(url);
const site = drizzle(connection, {schema});
const start = Math.floor(Date.now()/HOUR)*HOUR;
let now = start;
let seeders = 0, completed = 11, boot = start - HOUR;
let warm = true;
let count = 0;
const feed: WatchFeed = {
  status: async () => ({published:warm, uptimeSeconds:(now-boot)/1000, updatedAt:now}),
  counts: async hashes => {
    assert(hashes.length <= 256);
    count += hashes.length;
    return hashes.map(() => ({seeders,completed}));
  },
};
const hash = (i:number) => i.toString(16).padStart(40, '0');
const query = {action:'list', sort:'urgency', search:'', alerts:false, page:1} as const;
const first = async () => (await watchPage(site,query,now))!.rows[0]!;
const call = (enable:boolean) => changeWatch(site,{action:'call',hash:hash(0),enable},now);
const tick = () => collectSources(site,feed,now);
async function hour() {
  for (let i=0;i<30;i++) { now += 120_000; await tick(); }
}
try {
  await site.insert(schema.users).values({id:'lab-only',username:'private-member',passkey:'private-key'});
  await site.insert(schema.torrents).values(Array.from({length:262},(_,i) => ({
    id:'sample-'+i, uploaderId:i===260?null:'lab-only', name:'Sample '+i, infoHash:hash(i),
    size:100+i, isApproved:i!==261, torrentData:Buffer.from('metadata only'),
  })));
  await tick();
  assert.equal(count,0);
  assert(await changeWatch(site,{action:'toggle',enable:true},now));
  await Promise.all([tick(),tick()]);
  assert.equal(count,260);
  assert.equal((await first()).alert,false);
  assert(!await call(true));
  assert.equal((await first()).lastCompletion,null);
  console.log('OK disabled by default, two workers, 260 readings once, pending and unsynced excluded');
  completed++;
  await hour();
  assert.equal((await first()).lastCompletion,now);
  assert(!(await first()).alert);
  await hour();
  const row = await first();
  assert(row.alert && row.signal==='none' && row.copies===0);
  assert(await call(true));
  assert(await call(true));
  const calls = await memberCalls(site,now);
  assert.deepEqual(calls,[{hash:hash(0),name:'Sample 0'}]);
  assert(!JSON.stringify(row).includes('private'));
  for (const sort of ['copies','size','lastSeen','urgency'] as const) {
    const page = await watchPage(site,{...query,sort},now);
    assert(page?.more && page.rows.length===25);
    if (sort==='size') assert.equal(page.rows[0]!.size,360);
  }
  assert.equal((await watchPage(site,{...query,search:hash(261)},now))?.rows.length,0);
  console.log('OK 3 hourly observations, last completion delta, all sorts, one redacted call and no preservation badge');
  seeders=2;
  await hour();
  assert((await first()).alert);
  await hour();
  assert(!(await first()).alert);
  assert.deepEqual(await memberCalls(site,now),[]);
  assert.equal((await first()).signal,'single');
  console.log('OK recovery needs two healthy hours, two seeders are still one observed site');
  seeders=1;
  await hour(); await hour(); await hour();
  assert(await call(true));
  assert.deepEqual(await memberCalls(site,now+151000),[]);
  await collectSources(site,{...feed,status:async()=>undefined},now);
  assert((await first()).calling);
  warm=false;
  await tick();
  assert.equal((await first()).signal,'unknown');
  assert.deepEqual(await memberCalls(site,now),[]);
  warm=true;
  boot=now;
  now+=120_000;
  await tick();
  assert(!(await first()).alert);
  assert(!await call(true));
  console.log('OK single source, stale pulse, concurrent non-owner, restart and warm-up reset');
  await hour(); await hour();
  assert(await call(true));
  await site.update(schema.torrents).set({isActive:false}).where(eq(schema.torrents.id,'sample-0'));
  await site.update(schema.torrents).set({isActive:true}).where(eq(schema.torrents.id,'sample-0'));
  assert.deepEqual(await memberCalls(site,now),[]);
  assert(!await call(true));
  // A withdrawal and republication while the collector waits for its readings.
  await hour(); await hour(); await hour();
  assert(await call(true));
  now+=HOUR;
  await collectSources(site,{...feed,counts:async hashes=>{
    if (hashes.includes(hash(0))) {
      await site.update(schema.torrents).set({isActive:false}).where(eq(schema.torrents.id,'sample-0'));
      await site.update(schema.torrents).set({isActive:true}).where(eq(schema.torrents.id,'sample-0'));
    }
    return feed.counts(hashes);
  }},now);
  assert.deepEqual(await memberCalls(site,now),[]);
  assert(!(await first()).calling && !(await first()).alert);
  // A listing locked by a moderator is skipped, without waiting or failing.
  now+=HOUR;
  await site.transaction(async tx=>{
    await tx.update(schema.torrents).set({isActive:false}).where(eq(schema.torrents.id,'sample-0'));
    await tick();
  });
  assert.equal((await site.select().from(schema.sourceWatch).where(eq(schema.sourceWatch.torrentId,'sample-0'))).length,0);
  await site.update(schema.torrents).set({isActive:true}).where(eq(schema.torrents.id,'sample-0'));
  console.log('OK withdrawal during a collection never revives the call and never blocks');
  const link = schema.federationLinks;
  const imported = {action:'call',hash:hash(260),enable:true} as const;
  await site.insert(link).values({id:'B',generation:'g',exports:[],state:'active',remoteEpoch:'v1'});
  await site.insert(schema.federationSources).values({
    id:'remote',linkId:'B',infoHash:imported.hash,torrentId:'sample-260',
  });
  for (let i=0;i<3;i++) {
    await site.update(link).set({syncedAt:new Date(now+HOUR),canaryUntil:new Date(now+HOUR+90_000)});
    await hour();
  }
  assert(await changeWatch(site,imported,now));
  assert.equal((await memberCalls(site,now)).length,1);
  assert.deepEqual(await memberCalls(site,now+91_000),[]);
  await site.update(link).set({failureCount:1});
  assert.deepEqual(await memberCalls(site,now),[]);
  await site.update(link).set({failureCount:0,syncedAt:new Date(now-301_000)});
  assert.deepEqual(await memberCalls(site,now),[]);
  await site.update(link).set({syncedAt:new Date(now)});
  assert.equal((await memberCalls(site,now)).length,1);
  await site.transaction(tx=>quarantine(tx,'B'));
  assert.deepEqual(await memberCalls(site,now),[]);
  assert(!await changeWatch(site,imported,now));
  assert.equal((await watchPage(site,{...query,search:imported.hash},now))?.rows[0]?.signal,'unknown');
  console.log('OK imported listing, expired canary, sync failure, stale link, quarantine and call rejection');
  assert(await changeWatch(site,{action:'toggle',enable:false},now));
  assert.equal((await first()).signal,'unknown');
  // Start late in an hour with more rows than fit in eight passes.
  await site.insert(schema.torrents).values(Array.from({length:1800},(_,i) => ({
    id:'overflow-'+i,uploaderId:'lab-only',name:'Overflow '+i,infoHash:hash(i+300),
    size:100,isApproved:true,torrentData:Buffer.from('metadata only'),
  })));
  now = (Math.floor(now/HOUR)+1)*HOUR-60_000;
  assert(await changeWatch(site,{action:'toggle',enable:true},now));
  count=0;
  await tick();
  assert.equal(count,2048);
  const tail = async () => (await watchPage(site,{...query,search:hash(2099)},now))!.rows[0]!;
  assert.equal((await tail()).signal,'unknown');
  now+=60_000;
  await tick();
  assert.equal((await tail()).signal,'single');
  now+=60_000;
  await tick();
  assert.equal(count,2048+2060);
  console.log('OK 2060 eligible listings across an hour boundary, tail first and prefix exactly once');
  await site.insert(schema.settings).values({key:'federation_restore_hold',value:'hold'});
  assert.equal(await watchPage(site,query,now),null);
  assert(!await changeWatch(site,{action:'toggle',enable:true},now));
  console.log('OK withdrawal and republication, maintenance pause, recovery hold');
} finally { await connection.end(); }
