import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { drizzle } from 'drizzle-orm/postgres-js';
import { eq } from 'drizzle-orm';
import postgres from 'postgres';
import bencode from 'bencode';
import * as schema from '../../server/db/schema';
import { changePolicy } from '../../server/federation/management';
import { normalizeTorrent } from '../../server/utils/torrentFile';
import { authentic, envelope, issue, parsePartners, type Partner, type Query } from '../../server/federation/protocol';
import { serve } from '../../server/federation/catalog';
import { synchronize } from '../../server/federation/scheduler';
import { checkPartner, pull } from './manual';
import { rehearseRuntime } from './release-runtime';

const url=process.env.DATABASE_URL??'';
assert.match(url,/^postgres:\/\/lab_app:[a-f0-9]{48}@127\.0\.0\.1:\d+\/lab_a$/);
const bUrl=url.replace(/lab_a$/,'lab_b');
const sqlA=postgres(url,{onnotice:()=>{}});
const sqlB=postgres(bUrl,{onnotice:()=>{}});
const a=drizzle(sqlA,{schema}), b=drizzle(sqlB,{schema});
const {torrents,users,federationLinks:links}=schema;
const pause=readFileSync('scripts/db-pause-federation.sql','utf8');
const peer=(host:string)=>parsePartners(host+'.example@8.8.8.8@'+'ab'.repeat(32))[0]!;
const toA=peer('a'), toB=peer('b');
const file=(n:number)=>{
  const name='release-'+n;
  const {infoHash,data}=normalizeTorrent(bencode.encode({info:{
    name,length:20,private:1,'piece length':32,pieces:Buffer.alloc(20,n),
  }}));
  return {id:name,infoHash,name,size:20,torrentData:data,uploaderId:'owner',categoryId:'pilot',isApproved:true};
};
const readLink=async(site:typeof a,p:Partner)=>(await site.select().from(links).where(eq(links.id,p.id)))[0]!;
const imported=async(n:number)=>(await b.select().from(torrents).where(eq(torrents.infoHash,file(n).infoHash)))[0];
const send=async(p:Partner,q:Query)=>{
  const target=p===toA?toB:toA;
  const request=envelope.parse(issue(p,q));
  assert(authentic(target,request));
  return serve(p===toA?a:b,target.id,request.query);
};
const activate=async()=>{
  for (const [site,p] of [[a,toB],[b,toA]] as const) {
    const current=await readLink(site,p);
    assert.equal(await changePolicy(site,[p],{action:'activate',generation:current?.generation??null,
      id:p.id,exports:site===a?['pilot']:[],destination:site===b?'pilot':null}),false);
  }
  assert(await checkPartner(a,toB,await readLink(a,toB),send));
  assert(await checkPartner(b,toA,await readLink(b,toA),send));
};
async function seed() {
  const [role]=await sqlA`select rolsuper,rolcreatedb,rolcreaterole,current_setting('server_version') as version
    from pg_roles where rolname=current_user`;
  assert(role && !role.rolsuper && !role.rolcreatedb && !role.rolcreaterole);
  console.log('OK non-superuser on PostgreSQL',role.version);
  const [before]=await sqlA`select to_regclass('public.federation_links') as links`;
  assert.equal(before!.links,null);
  await sqlA`insert into users(id,username,passkey,uploaded,downloaded) values('owner','owner','fixture',41,17)`;
  await sqlA`insert into categories(id,name,slug) values ('pilot','Pilot','pilot'),('other','Other','other')`;
  const legacy=file(0);
  await sqlA`insert into torrents(id,info_hash,name,size,uploader_id,is_approved,category_id,torrent_data)
    values('local',${legacy.infoHash},'Before upgrade',20,'owner',true,'other',${legacy.torrentData})`;
  console.log('OK v2.1.0 existing installation seeded before migrations');
}
async function exercise() {
  const start=Date.now();
  const check=readFileSync('scripts/db-check-federation.sql','utf8');
  for (const sql of [sqlA,sqlB]) assert.equal((await sql.unsafe(check)).length,0);
  await sqlA.begin(async tx=>{
    await tx`alter table uploads disable trigger federation_artwork_file`;
    const issues=await tx.unsafe(check);
    assert.deepEqual(issues.map(row=>row.trigger_name),['federation_artwork_file']);
    await tx`alter table uploads enable trigger federation_artwork_file`;
  });
  assert.equal((await sqlA.unsafe(check)).length,0);
  console.log('OK federation triggers on both databases, disabled artwork trigger detected');
  for (const site of [a,b]) {
    assert.deepEqual(await site.select({uploaded:users.uploaded,downloaded:users.downloaded}).from(users),
      [{uploaded:41,downloaded:17}]);
    const [legacy]=await site.select().from(torrents);
    assert.equal(legacy?.name,'Before upgrade');
    assert.equal(legacy.uploaderId,'owner');
    assert.equal(legacy.categoryId,'other');
    assert.equal(legacy.isApproved,true);
    assert.equal(legacy.infoHash,file(0).infoHash);
    assert.deepEqual(legacy.torrentData,file(0).torrentData);
    assert.deepEqual(await site.select().from(schema.federationSources),[]);
    assert.deepEqual(await site.select().from(links),[]);
    assert.deepEqual(await site.select().from(schema.federationCredentials),[]);
    assert.deepEqual(await site.select().from(schema.federationOutbox),[]);
    await site.insert(schema.settings).values({key:'warrant_canary',value:JSON.stringify({
      epoch:'release',statement:'Local exercise',publishedAt:new Date().toISOString(),validDays:1,
    })});
  }
  await a.insert(torrents).values([file(1),{...file(2),categoryId:'other'}]);
  assert.equal(await serve(a,toB.id,{action:'list',after:'',check:[]}),null);
  assert.deepEqual(await a.select().from(schema.federationOutbox),[]);
  console.log('OK two schema pushes, original torrent, owner and both ratio counters intact, no links, sources or offers');
  await activate();
  const sync=async()=>pull(b,toA,await readLink(b,toA),send);
  await sync();
  assert.equal((await imported(1))?.isApproved,false);
  assert.equal(await imported(2),undefined);
  await b.update(torrents).set({isApproved:true}).where(eq(torrents.infoHash,file(1).infoHash));
  const live=await readLink(b,toA);
  await sqlB`insert into federation_peer_scopes(id,link_id,generation,category_id)
    values ('scope',${live.id},${live.generation},'pilot')`;
  await sqlB`insert into federation_peer_choices(id,user_id,scope_id,notice,accepted_at,expires_at)
    values ('choice','owner','scope',1,now(),now()+interval '1 hour')`;
  for (const state of ['revoked','quarantined']) {
    await b.insert(links).values({id:state,generation:randomUUID(),exports:[],state});
  }
  await a.insert(torrents).values(file(3));
  let interrupted=false;
  const credit=async()=>{
    await sqlB`update users set uploaded=uploaded+1 where id='owner'`;
  };
  const writer=async()=>{ for(let i=0;i<50;i++) await credit(); };
  await pull(b,toA,live,async(p,q)=>{
    const response=await send(p,q);
    if (q.action==='get') {
      interrupted=true;
      assert((await readLink(b,toA)).leaseToken);
      await Promise.all([sqlB.unsafe(pause),writer(),writer(),writer(),writer()]);
    }
    return response;
  });
  assert(interrupted);
  assert.equal(await imported(3),undefined);
  const stopped=await readLink(b,toA);
  assert.equal(stopped.state,'paused');
  assert.equal(stopped.leaseToken,null);
  assert.notEqual(stopped.generation,live.generation);
  assert.equal(stopped.remoteEpoch,null);
  assert.deepEqual(await b.select().from(schema.federationPeerChoices),[]);
  assert.deepEqual(await b.select().from(schema.federationPeerScopes),[]);
  assert.equal((await imported(1))?.isApproved,true);
  await sqlB.unsafe(pause);
  assert.deepEqual(await readLink(b,toA),stopped);
  assert.equal(await changePolicy(b,[toA],{action:'activate',generation:live.generation,
    id:toA.id,exports:[],destination:'pilot'}),null);
  assert.deepEqual((await b.select().from(links)).map(l=>l.state).sort(),['paused','quarantined','revoked']);
  console.log('OK 200 concurrent counter writes, delayed object fenced, manual approval retained, scopes cleared, pause idempotent');

  await sqlA.unsafe(pause);
  await a.update(torrents).set({isActive:false}).where(eq(torrents.id,file(1).id));
  await a.insert(torrents).values(file(4));
  await b.update(torrents).set({name:'Edited during pause'}).where(eq(torrents.id,'local'));
  const [withdrawal]=await sqlA`select offered from federation_outbox where info_hash=${file(1).infoHash}`;
  assert.equal(withdrawal!.offered,false);
  assert.equal(await serve(a,toB.id,{action:'list',after:'',check:[]}),null);
  let contacted=0;
  const counted=async(p:Partner,q:Query)=>{ contacted++; return send(p,q); };
  await synchronize(b,toA,live,counted,()=>assert.fail());
  assert.equal(contacted,0);
  assert.equal((await readLink(b,toA)).state,'paused');
  if (process.env.LAB_PREVIOUS) await rehearseRuntime(bUrl,credit);
  assert.deepEqual(await readLink(b,toA),stopped);
  const [owner]=await b.select().from(users);
  assert.equal(owner!.uploaded,241+(process.env.LAB_PREVIOUS?4:0));
  assert.equal(owner!.downloaded,17);
  assert.equal((await imported(0))?.name,'Edited during pause');
  await activate();
  process.env.FEDERATION_DISABLED='true';
  try {
    await b.update(links).set({nextCheckAt:null}).where(eq(links.id,toA.id));
    await synchronize(b,toA,await readLink(b,toA),counted,()=>assert.fail());
  } finally { delete process.env.FEDERATION_DISABLED; }
  assert.equal(contacted,0);
  for (let i=0;i<4;i++) await sync();
  assert.equal((await imported(1))?.isActive,false);
  assert.equal(await imported(2),undefined);
  for (const n of [3,4]) assert.equal((await imported(n))?.isApproved,false);
  assert.equal((await imported(0))?.uploaderId,'owner');
  assert.deepEqual(await a.select().from(schema.federationOutbox)
    .where(eq(schema.federationOutbox.infoHash,file(0).infoHash)),[]);
  assert.deepEqual(await b.select().from(schema.federationSources)
    .where(eq(schema.federationSources.infoHash,file(0).infoHash)),[]);
  assert.equal((await imported(0))?.name,'Edited during pause');
  assert.deepEqual(await b.select().from(schema.federationPeerChoices),[]);
  console.log('OK disabled worker made zero calls, explicit reactivation applied withdrawal and two pending proposals, no scope expansion');
  console.log('L02 elapsed',Date.now()-start,'ms excluding schema setup');
}
try {
  if (process.argv[2]==='--seed') await seed();
  else await exercise();
} finally { await Promise.all([sqlA.end(),sqlB.end()]); }
