import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { setTimeout as sleep } from 'node:timers/promises';
import { eq } from 'drizzle-orm';
import bencode from 'bencode';
import { categories, federationLinks, settings, torrents, users } from '../../../server/db/schema';
import { changePolicy } from '../../../server/federation/management';
import { serve } from '../../../server/federation/catalog';
import { MAX_RESPONSE, parsePartners } from '../../../server/federation/protocol';
import { succession, successionSchema } from '../../../server/federation/succession';
import { grantSchema, HOUR, packetSchema } from '../../../server/federation/successionProof';
import { Overloaded } from '../../../server/federation/lease';
import { capacityReport, reserve, settle } from '../../../server/federation/capacity';
import { checkPartner, pull } from '../manual';
import { secret } from '../v1/cluster';
import { databaseFor, type Site } from './services';
import { recoveryBatches } from './workload';
import { assignment, pacer } from './asymmetric';

type Store=ReturnType<typeof databaseFor>;
const category='recovery';

// Hold the available shared output allowance across one real delivery attempt.
// The competing reservation sends no bytes. The manual charge must roll back.
async function congestedDelivery<T>(store:Store,issue:()=>Promise<T>) {
  const before=await capacityReport(store.db);
  assert(before && !before.active && !before.output.waiting);
  const held=await reserve(store.db,{side:'output',id:'lab-pressure',max:MAX_RESPONSE});
  let retryMs=0;
  const start=Date.now();
  try {
    await assert.rejects(issue(),(error:unknown)=>{
      if(!(error instanceof Overloaded)) return false;
      retryMs=Number(error.retryAfter)*1000;
      return retryMs===1000;
    });
    const queued=await capacityReport(store.db);
    assert(queued && queued.active===1 && queued.output.waiting===1);
    assert.equal(queued.output.delayed,before.output.delayed+1);
    assert.equal(queued.output.bytes,before.output.bytes);
  } finally { await settle(store.db,held,0,0); }
  await sleep(retryMs);
  const delivery=await issue();
  const after=await capacityReport(store.db);
  assert(after && !after.active && !after.output.waiting);
  return {delivery,pressure:{reserved:held.bytes,retryMs,elapsedMs:Date.now()-start}};
}

function account(store:Store) {
  const key=secret();
  const run=(command:unknown)=>succession(store.db,key,successionSchema.parse(command));
  const link=async (id:string)=>(await store.db.select().from(federationLinks).where(eq(federationLinks.id,id)))[0]!;
  return {...store,run,link};
}

// One signed mandate per measured recovery window. All recipients start empty.
function listing(i:number) {
  const name='recovery-'+i+'.bin';
  const piece=createHash('sha1').update(Buffer.alloc(16384,i)).digest();
  const info={name,private:1,length:16384*1600,'piece length':16384,pieces:Buffer.concat(Array(1600).fill(piece))};
  return {id:name,name,infoHash:createHash('sha1').update(bencode.encode(info)).digest('hex'),
    torrentData:Buffer.from(bencode.encode({info})),size:info.length,categoryId:category,isApproved:true,uploaderId:'owner'};
}

export async function prepareRecovery(a:Site,b:Site,c:Site,rounds:number,extra:Store[]) {
  const origin=databaseFor('sync'),d=databaseFor('d'),e=databaseFor('e');
  extra.push(origin,d,e);
  const source=account(origin);
  const keepers=[account(b),account(c)];
  const recipients=[account(d),account(e)];
  const all=[source,...keepers,...recipients];
  for (const host of all) await host.db.insert(categories).values({id:category,name:'Recovery',slug:category});
  for (const host of [source,...recipients]) {
    await host.db.insert(settings).values({key:'warrant_canary',value:JSON.stringify({
      epoch:randomUUID(),statement:'Lab',publishedAt:new Date().toISOString(),validDays:1,
    })});
  }
  await source.db.insert(users).values({id:'owner',username:'owner',passkey:secret().slice(0,32)});
  const keys=await Promise.all(all.map(async s=>(await s.run({action:'identity'})).publicKey!));
  assert.equal(new Set(keys).size,5);
  const pin=keys[0]!,targets=keys.slice(3);
  const channels=keepers.map((keeper,i)=>{
    const key=secret();
    const out=parsePartners((i?'c':'b')+'.example@192.0.2.2@'+key)[0]!;
    const incoming=parsePartners('origin.example@192.0.2.4@'+key)[0]!;
    return {keeper,out,incoming};
  });
  for (const {keeper,out,incoming} of channels) {
    for (const [site,peer] of [[source,out],[keeper,incoming]] as const) {
      assert.equal(await changePolicy(site.db,[peer],{action:'activate',id:peer.id,generation:null,
        exports:site===source?[category]:[],destination:site===source?null:category}),false);
    }
  }
  const objects=Array.from({length:rounds*recoveryBatches},(_,i)=>listing(i));
  await source.db.insert(torrents).values(objects);
  for (const {keeper,out,incoming} of channels) {
    assert(await checkPartner(source.db,out,await source.link(out.id),(_,q)=>serve(keeper.db,incoming.id,q)));
    assert(await checkPartner(keeper.db,incoming,await keeper.link(incoming.id),(_,q)=>serve(source.db,out.id,q)));
    for(let i=0;i<rounds;i++) {
      // Pace the larger timing corpus within the origin's shared output budget.
      if(rounds>4) await sleep(350);
      assert(await pull(keeper.db,incoming,await keeper.link(incoming.id),(_,q)=>serve(source.db,out.id,q)));
    }
    const rows=await keeper.db.update(torrents).set({isApproved:true}).where(eq(torrents.categoryId,category)).returning({id:torrents.id});
    assert.equal(rows.length,objects.length);
  }

  // Backdate only synthetic mandates and closure declarations in the driver.
  // Never move the database, running services or measured request clocks.
  const real=Date.now;
  const cases:{id:string;hashes:string[]}[]=[];
  Date.now=()=>real()-HOUR-10_000;
  try {
    for(let i=0;i<rounds;i++) {
      const hashes=objects.slice(i*recoveryBatches,(i+1)*recoveryBatches).map(t=>t.infoHash);
      const grant=grantSchema.parse((await source.run({action:'issue',hashes,keepers:keys.slice(1,3),
        links:channels.map(x=>x.out.id),days:1,waitHours:1,confirm:true})).artifact);
      for (const {keeper,incoming} of channels) {
        const held=await keeper.run({action:'hold',link:incoming.id,pin,grant,confirm:true});
        assert.equal(held.report?.filter(r=>r.reason==='eligible').length,recoveryBatches);
      }
      cases.push({id:grant.body.id,hashes});
    }
    await origin.sql.end();
    extra.splice(extra.indexOf(origin),1);
    for (const {keeper,incoming} of channels) {
      assert.equal(await checkPartner(keeper.db,incoming,await keeper.link(incoming.id),async()=>({valid:false})),false);
      assert.equal((await keeper.link(incoming.id)).state,'quarantined');
      for(const {id} of cases) await keeper.run({action:'incident',id,confirm:true});
      await assert.rejects(keeper.run({action:'approve',...cases[0],targets,confirm:true}),/Invalid succession evidence/);
    }
  } finally { Date.now=real; }

  const stores=[a,b,c,d,e];
  async function budgets() {
    return Promise.all(stores.map(async store=>{
      const report=await capacityReport(store.db);
      assert(report && !report.active && !report.input.waiting && !report.output.waiting);
      const links=await store.db.select({sent:federationLinks.sentBytes}).from(federationLinks);
      return {...report,sent:links.reduce((n,link)=>n+link.sent,0)};
    }));
  }
  let next=0;
  async function rebuild(pressure=false,asymmetric=false) {
    const started=Date.now();
    const {id,hashes}=cases[next++]!;
    const approvals=await Promise.all(keepers.map(async keeper=>
      (await keeper.run({action:'approve',targets,id,hashes,confirm:true})).artifact));
    const approved=Date.now();
    const batches=[];
    const transfer=pacer();
    async function setRate(slot:number,restore:number) {
      const {db}=keepers[slot]!;
      const before=await capacityReport(db);
      assert(before);
      const policy={...before.policy,restore};
      const after=await capacityReport(db,{policy,revision:before.revision});
      assert.deepEqual(after?.policy,policy);
    }
    if(asymmetric) await Promise.all([setRate(0,64),setRate(1,192)]);
    for(const [index,hash] of hashes.entries()) {
      if(asymmetric) {
        if(index===4) await setRate(1,64);
      } else await sleep(Math.max(0,started+index*1000-Date.now()));
      const sent=await Promise.all(recipients.map(async (target,j)=>{
        const {slot,perSecond}=asymmetric ? assignment(index,j) : {slot:(j+index)%2,perSecond:1};
        const keeper=keepers[slot]!;
        const issue=()=>keeper.run({action:'deliver',id,approvals,hashes:[hash],to:targets[j],confirm:true});
        const attempt=pressure && index===3 ? await congestedDelivery(keeper,issue) : null;
        const delivery=attempt?.delivery ?? await issue().catch(async error=>{
          if(!(error instanceof Overloaded)) throw error;
          await sleep(Number(error.retryAfter)*1000);
          return issue();
        });
        const body=Buffer.from(JSON.stringify(delivery.artifact));
        const wire=asymmetric ? await transfer(slot,perSecond,body) : null;
        const packet=packetSchema.parse(wire ? JSON.parse(wire.received.toString()) : delivery.artifact);
        const result=await target.run({action:'receive',destination:category,pin,packet,confirm:true});
        assert.equal(result.accepted,1);
        return {slot,bytes:body.length,pressure:attempt?.pressure,
          wire:wire ? {atMs:wire.atMs,limitKiB:perSecond*64} : undefined};
      }));
      batches.push({at:Date.now(),sent});
    }
    if(asymmetric) {
      const limits=await Promise.all(keepers.map(async k=>(await capacityReport(k.db))?.policy.restore));
      assert.deepEqual(limits,[64,64]);
    }
    return {started,approved,batches};
  }
  async function verify() {
    for (const target of recipients) {
      const rows=await target.sql`select t.info_hash,t.torrent_data,t.is_approved,t.uploader_id,s.link_id,s.available
        from torrents t left join federation_sources s on s.torrent_id=t.id`;
      assert.equal(rows.length,next*recoveryBatches);
      assert.equal(new Set(rows.map(r=>r.info_hash)).size,rows.length);
      for(const row of rows) {
        const index=objects.findIndex(o=>o.infoHash===row.info_hash);
        assert(index>=0 && index<rows.length && objects[index]!.torrentData.equals(row.torrent_data));
        assert(!row.is_approved && row.uploader_id===null && row.available);
        assert.equal(row.link_id,'succession:'+cases[Math.floor(index/recoveryBatches)]!.id);
      }
      assert.equal((await target.db.select().from(users)).length,0);
    }
    return next*recoveryBatches;
  }
  return {budgets,rebuild,verify};
}
export type Recovery=Awaited<ReturnType<typeof prepareRecovery>>;
