import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createConnection, createServer } from 'node:net';
import { eq } from 'drizzle-orm';
import * as schema from '../../../server/db/schema';
import { HOUR, approvalSchema, grantSchema, packetSchema, type Packet } from '../../../server/federation/successionProof';
import { checkPartner } from '../manual';
import { remote, upload } from './cluster';
import { allowed, ba, ca, digest, hashes, reduced, samples, type Site } from './fixture';

type Anchor={pin:string;kb:string;kc:string;main:{id:string;revisions:{hash:string;revision:string;confirmed:number}[]};
  recalled:{id:string};staleCanary:unknown};
const clock=Date.now;

// A manual envelope has to arrive intact before it can enter the local API.
// Close an actual test stream mid-document, without touching the other site.
async function interrupt(packet:Packet) {
  const bytes=Buffer.from(JSON.stringify(packet));
  const half=Math.floor(bytes.length/2);
  if (remote) {
    await upload('D',bytes,true);
    return half;
  }
  const server=createServer(socket=>socket.end(bytes.subarray(0,half))).listen(0,'127.0.0.1');
  await once(server,'listening');
  try {
    const addr=server.address();
    assert(addr && typeof addr!=='string');
    const reader=createConnection(addr.port,'127.0.0.1');
    const chunks:Buffer[]=[];
    for await (const chunk of reader) chunks.push(Buffer.from(chunk));
    const partial=Buffer.concat(chunks);
    assert.equal(partial.length,half);
    assert.throws(()=>packetSchema.parse(JSON.parse(partial.toString())));
    return half;
  } finally { server.close(); }
}

async function verify(target:Site,expected:string[],id:string,anchor:Anchor) {
  const rows=await target.client`select t.info_hash as hash,t.torrent_data as data,t.id,t.name,t.uploader_id,
    t.is_approved,t.is_active,s.offer_epoch,s.available,s.link_id,st.seeders,st.leechers,st.completed
    from torrents t left join federation_sources s on s.torrent_id=t.id
    left join torrent_stats st on st.info_hash=t.info_hash order by t.info_hash`;
  assert.deepEqual(rows.map(row=>row.hash),expected.slice().sort());
  for (const row of rows) {
    const original=samples.find(item=>item.hash===row.hash);
    assert(original && Buffer.isBuffer(row.data) && row.data.equals(original.bytes),'exact sanitized bytes');
    assert.equal(row.name,original.info.name);
    assert(row.uploader_id===null && !row.is_approved && row.is_active && row.available);
    assert.equal(row.offer_epoch,id);
    assert.equal(row.link_id,'succession:'+id);
    assert(!row.id.includes('PRIVATE') && row.seeders===0 && row.leechers===0 && row.completed===0);
  }
  assert.equal((await target.client`select id from users`).length,0);
  const cases=await target.client`select mandate,evidence from succession_cases`;
  assert.equal(cases.length,1);
  const grant=grantSchema.parse(JSON.parse(cases[0]!.mandate));
  assert.equal(grant.body.origin,anchor.pin);
  assert.equal(grant.body.id,id);
  const objects=[];
  for (const row of rows) {
    const item=grant.body.items.find(entry=>entry.hash===row.hash);
    const original=anchor.main.revisions.find(entry=>entry.hash===row.hash);
    assert(original && item);
    const revision=digest(Buffer.from(JSON.stringify(item)));
    const sha256=digest(row.data);
    assert.equal(sha256,item.digest);
    assert.equal(revision,original.revision);
    objects.push({hash:item.hash,sha256,revision});
  }
  assert.equal(JSON.parse(cases[0]!.evidence).length,2);
  return {expected:expected.length,recovered:rows.length,forbidden:0,privateAccounts:0,objects};
}

export async function restore(b:Site,c:Site,d:Site,e:Site,anchor:Anchor) {
  const {pin,kb,kc,main,recalled}=anchor;
  const {id}=main;
  const start=performance.now();
  const [kd,ke]=await Promise.all([d.initialize(),e.initialize()]);
  assert.equal(new Set([pin,kb,kc,kd,ke]).size,5);
  const targets=[kd,ke];
  const decision={action:'approve',targets,id,hashes:allowed,confirm:true};
  const keepers=[[b,ba!],[c,ca!]] as const;
  const fail=async (promise:Promise<unknown>)=>assert.rejects(promise,/Invalid succession evidence/);
  await Promise.all(keepers.map(async ([keeper,peer])=>{
    assert.equal(await checkPartner(keeper.site,peer,await keeper.current(peer.id),async()=>({valid:false})),false);
    assert.equal((await keeper.current(peer.id)).state,'quarantined');
    for (const key of [id,recalled.id]) await keeper.run({action:'incident',id:key,confirm:true});
    await fail(keeper.run(decision));
    const report=await keeper.run({action:'inspect',id});
    assert.equal(report.report?.filter(r=>r.reason==='eligible').length,allowed.length);
  }));
  const detected=performance.now();
  console.log('Origin offline. Both keepers quarantined. Early approvals refused.');
  let cutBytes=0;
  let staleCalls=0;
  const sent={B:0,C:0};
  Date.now=()=>clock()+HOUR+1000;
  try {
    await fail(b.run({...decision,hashes:[hashes[5]]}));
    const veto={...decision,id:recalled.id,hashes:[hashes[4]]};
    await c.run({action:'withdraw',id:recalled.id,confirm:true});
    const sole=approvalSchema.parse((await b.run(veto)).artifact);
    await fail(c.run(veto));
    await fail(b.run({action:'deliver',id:recalled.id,hashes:veto.hashes,approvals:[sole,sole],to:kd,confirm:true}));
    const original=samples[1]!;
    const where=eq(schema.torrents.infoHash,original.hash);
    const alter=async (torrentData:Buffer|null)=>c.site.update(schema.torrents).set({torrentData}).where(where);
    for (const damage of [null,Buffer.from('damaged')]) {
      await alter(damage);
      const review=await c.run({action:'inspect',id});
      assert.equal(review.report?.find(r=>r.hash===original.hash)?.reason,'conflict');
      await fail(c.run(decision));
    }
    const [intact]=await b.site.select({bytes:schema.torrents.torrentData}).from(schema.torrents).where(where);
    assert(intact && intact.bytes?.equals(original.bytes));
    await alter(intact.bytes);
    const approvals=await Promise.all([b,c].map(async keeper=>approvalSchema.parse((await keeper.run(decision)).artifact)));
    const signed=performance.now();
    console.log('Single-signer withdrawal, missing and corrupt copies blocked. Two approvals verified.');
    async function send(keeper:Site,to:string,selection:string[]) {
      const delivery={action:'deliver',id,approvals,hashes:selection,to,confirm:true};
      const packet=packetSchema.parse((await keeper.run(delivery)).artifact);
      const json=JSON.stringify(packet);
      assert(!json.includes('PRIVATE'));
      sent[keeper===b?'B':'C']+=Buffer.byteLength(json);
      return packet;
    }
    async function receive(site:Site,envelope:Packet,count:number) {
      assert(site.name==='D' || site.name==='E');
      const packet=remote?packetSchema.parse(JSON.parse((await upload(site.name,Buffer.from(JSON.stringify(envelope)))).toString())):envelope;
      const preview=await site.run({action:'simulate',pin,packet});
      assert(preview.report?.every(r=>r.reason==='eligible'));
      const cmd={action:'receive',destination:'lab',pin,packet,confirm:true};
      assert.equal((await site.run(cmd)).accepted,count);
      return cmd;
    }
    const remainder=allowed.filter(hash=>!reduced.includes(hash));
    const [first,filtered]=await Promise.all([send(b,kd,reduced),send(c,ke,reduced)]);
    await fail(e.run({action:'simulate',pin,packet:first}));
    const [retry]=await Promise.all([receive(d,first,2),receive(e,filtered,2)]);
    const subset=await verify(e,reduced,id,anchor);
    const [second,expanded]=await Promise.all([send(c,kd,remainder),send(b,ke,remainder)]);
    [cutBytes]=await Promise.all([interrupt(second),receive(e,expanded,2)]);
    const interim=await verify(d,reduced,id,anchor);
    const fullE=await verify(e,allowed,id,anchor);
    assert.equal((await d.run(retry)).accepted,0);
    await receive(d,second,2);
    const transferred=performance.now();
    const fullD=await verify(d,allowed,id,anchor);
    for (const [keeper,peer] of keepers) {
      const stale=await checkPartner(keeper.site,peer,await keeper.current(peer.id),async()=>{
        staleCalls++;
        return anchor.staleCanary;
      });
      assert(!stale && (await keeper.current(peer.id)).state==='quarantined');
    }
    assert.equal(staleCalls,0);
    const reconciled=performance.now();
    for (const target of [d,e]) {
      const published=await target.site.update(schema.torrents).set({isApproved:true}).returning({hash:schema.torrents.infoHash});
      assert.equal(published.length,allowed.length);
    }
    const revisions=main.revisions.map(item=>({...item,ageAtRecoveryMs:clock()-item.confirmed}));
    assert.deepEqual(revisions.map(r=>r.hash).sort(),allowed.slice().sort());
    console.log('Exact manifests confirmed on both successors. Opening approved local catalogues.');
    return {revisions,subset,interim,D:fullD,E:fullE,originContactsAfterShutdown:staleCalls,
      anomalies:{withdrawn:1,unmandated:1,missing:1,corrupt:1,manualRepairs:1,interrupted:1},
      generatedEnvelopeBytes:sent,extraTruncatedBytes:cutBytes,simulatedWaitMs:HOUR+1000,
      phasesMs:{detectAndIdentify:Math.round(detected-start),decisionAndFaultTests:Math.round(signed-detected),
        transferAndPartialChecks:Math.round(transferred-signed),finalChecks:Math.round(reconciled-transferred),
        publication:Math.round(performance.now()-reconciled)}};
  } finally { Date.now=clock; }
}
