// Three independent ephemeral PostgreSQL clusters. The controller never
// generates a peer address or calls a public tracker.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { eq } from 'drizzle-orm';
import { federationPeerChoices, settings, torrents, users } from '../../server/db/schema';
import { archiveClearance } from '../../server/federation/archive';
import { serve } from '../../server/federation/catalog';
import { changePolicy } from '../../server/federation/management';
import { changePeerScope, peerChoices, previewEligibility } from '../../server/federation/peerConsent';
import { parsePartners, type Partner } from '../../server/federation/protocol';
import { pilotNotice } from '../../shared/utils/peerConsent';
import { checkPartner } from './manual';
import { consentMatrix } from './consent';
import { cluster, type Name } from './v1/cluster';
import { connect, samples, type Site } from './v1/fixture';

const nodes: {service:Site;close:()=>Promise<void>}[]=[];
const start=async (name:Name)=>{
  const db=await cluster(name);
  const service=connect(name,db.url);
  nodes.push({service,close:db.close});
  await service.initialize();
  await service.site.insert(users).values({id:'owner',username:'owner',passkey:'private-'+name});
  await service.site.insert(torrents).values(samples.slice(0,2).map((sample,index)=>({
    id:'local'+index,infoHash:sample.hash,torrentData:sample.bytes,uploaderId:'owner',
    categoryId:'lab',isApproved:index===0,name:sample.info.name,size:sample.info.length,
  })));
  return service;
};
const [ab]=parsePartners('b.example@8.8.8.8@'+'ab'.repeat(32));
const [ba,bc]=parsePartners('a.example@8.8.8.8@'+'ab'.repeat(32)+',c.example@8.8.8.8@'+'bc'.repeat(32));
const [cb]=parsePartners('b.example@8.8.8.8@'+'bc'.repeat(32));
async function pair(a:Site,b:Site,p:Partner,q:Partner) {
  for (const [s,peer] of [[a,p],[b,q]] as const) {
    assert.equal(await changePolicy(s.site,[peer],{action:'activate',id:peer.id,generation:null,
      exports:['lab'],destination:'lab'}),false);
  }
  assert(await checkPartner(a.site,p,await a.current(p.id),(_,cmd)=>serve(b.site,q.id,cmd)));
  assert(await checkPartner(b.site,q,await b.current(q.id),(_,cmd)=>serve(a.site,p.id,cmd)));
}
async function enroll(s:Site,peer:Partner) {
  const link=await s.current(peer.id);
  assert(await changePeerScope(s.site,[peer],{action:'open',linkId:link.id,generation:link.generation,
    categoryId:'lab',confirm:true}));
  const offer=await peerChoices(s.site,[peer],'owner',{action:'list'});
  const scope=offer?.[0]?.scope;
  assert(scope);
  const choice=await peerChoices(s.site,[peer],'owner',{action:'join',scope,notice:pilotNotice,confirm:true});
  assert(choice?.[0]?.choice);
}
try {
  const a=await start('A'),b=await start('B');
  await pair(a,b,ab!,ba!);
  await consentMatrix(a.site,b.site,ab!,ba!,bc!,samples[0]!.hash,samples[1]!.hash,async()=>{
    const c=await start('C');
    await pair(b,c,bc!,cb!);
    await enroll(c,cb!);
    console.log('Third site enrolled independently after the A/B agreement');
  },'lab');
  await enroll(b,ba!);
  const req={userId:'owner',hash:samples[0]!.hash,role:'seed' as const,accepted:true};
  assert(await previewEligibility(b.site,ba!,req));
  const incarnation=(await b.current(ba!.id)).generation;
  const permit=(disabled=false)=>spawnSync('./node_modules/.bin/tsx',
    ['scripts/archive-clearance.ts',ba!.id,incarnation],{timeout:10000,env:{
      PATH:process.env.PATH,DATABASE_URL:b.url,NODE_ENV:'test',FEDERATION_DISABLED:String(disabled),
    }});
  const approved=permit();
  assert.equal(approved.status,0);
  assert.equal(approved.stdout.length,0);
  assert.equal(permit(true).status,1);
  // A held database refuses even a still-valid agreement and a healthy canary.
  await b.site.insert(settings).values({key:'federation_restore_hold',value:'rehearsal'});
  assert.equal(permit().status,1);
  await assert.rejects(previewEligibility(b.site,ba!,req),/Federation locked/);
  await b.site.delete(settings).where(eq(settings.key,'federation_restore_hold'));
  console.log('OK database recovery hold blocks deposit and peer choice even with valid consent');
  assert(await archiveClearance(b.site,ba!.id,incarnation));
  assert(!await archiveClearance(b.site,ba!.id,'previous-generation'));
  await a.site.delete(settings).where(eq(settings.key,'warrant_canary'));
  assert.equal(await checkPartner(b.site,ba!,await b.current(ba!.id),(_,cmd)=>serve(a.site,ab!.id,cmd)),false);
  assert.equal((await b.current(ba!.id)).state,'quarantined');
  assert(!await archiveClearance(b.site,ba!.id,incarnation));
  assert.equal(permit().status,1);
  assert(await archiveClearance(b.site,bc!.id,(await b.current(bc!.id)).generation));
  console.log('OK archive deposits require current agreement and stop on quarantine');
  assert.equal((await b.current(bc!.id)).state,'active');
  assert.equal(await previewEligibility(b.site,ba!,req),null);
  assert.equal((await b.site.select().from(federationPeerChoices)).length,0);
  console.log('OK canary isolates A, removes choices, keeps link B/C active');
} finally {
  await Promise.allSettled(nodes.map(n=>n.service.client.end({timeout:3})));
  const released=await Promise.allSettled(nodes.map(n=>n.close()));
  for (const result of released) if (result.status==='rejected') throw result.reason;
}
