import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import { eq } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/postgres-js';
import postgres from 'postgres';
import bencode from 'bencode';
import sharp from 'sharp';
import * as schema from '../../server/db/schema';
import { normalizeTorrent } from '../../server/utils/torrentFile';
import { parsePartners } from '../../server/federation/protocol';
import { clearance } from '../../server/federation/canary';
import { serve } from '../../server/federation/catalog';
import { changePolicy } from '../../server/federation/management';
import { succession, successionSchema } from '../../server/federation/succession';
import { grantSchema, approvalSchema, packetSchema, HOUR, newSiteKey, openShipment, pack } from '../../server/federation/successionProof';
import { checkPartner, pull, due } from './manual';
import { synchronize } from '../../server/federation/scheduler';
import { capacityReport, defaults } from '../../server/federation/capacity';
import { acquire, release, Overloaded } from '../../server/federation/lease';
import { answerChallenge, auditCustody, depositSchema, progress, protectionAlert, identityAt, storageDecision } from '../../server/federation/protection';
import { storage, protectionSchema } from '../../server/federation/storage';
import { withdrawalImpact } from '../../server/federation/preview';
import { monitorPage, queueChecks } from '../../server/federation/monitor';
import { locked } from '../../server/federation/catalog';

const url=process.env.DATABASE_URL || '';
assert.match(url,/^postgres:\/\/postgres:[a-f0-9]{48}@127\.0\.0\.1:\d+\/lab_a$/);
const sites=['a','b','c','d','e'].map(name=>{
  const client=postgres(url.replace(/lab_a$/,'lab_'+name),{onnotice:()=>{}});
  const site=drizzle(client,{schema});
  const secret=randomBytes(32).toString('hex');
  const run=(command:unknown)=>succession(site,secret,successionSchema.parse(JSON.parse(JSON.stringify(command))));
  return {site,client,run,secret};
});
const [a,b,c,d,e]=sites;
const {federationLinks:links,torrents}=schema;
const current=async (s:typeof a,id:string)=>(await s.site.select().from(links).where(eq(links.id,id)))[0]!;
const [ab,ac]=parsePartners('b.example@8.8.8.8@'+'ab'.repeat(32)+',c.example@8.8.8.8@'+'ac'.repeat(32));
const [ba]=parsePartners('a.example@8.8.8.8@'+'ab'.repeat(32));
const [ca]=parsePartners('a.example@8.8.8.8@'+'ac'.repeat(32));
const clock=Date.now;
const hashes:string[]=[];
try {
  for (const {site} of sites) {
    await site.insert(schema.categories).values({id:'lab',name:'Lab',slug:'lab'});
    await site.insert(schema.settings).values({key:'warrant_canary',value:JSON.stringify({
      epoch:randomUUID(),statement:'Lab',publishedAt:new Date().toISOString(),validDays:5,
    })});
  }
  const [pin,kb,kc,kd,ke]=await Promise.all(sites.map(async s=>(await s.run({action:'identity'})).publicKey!));
  const other=newSiteKey(b.secret).publicKey;
  assert.equal((await b.run({action:'identity'})).publicKey,kb);
  assert.equal(new Set([pin,kb,kc,kd,ke]).size,5);
  await a.site.insert(schema.users).values({id:'owner',username:'private-account',passkey:'PRIVATE'});
  for (let i=0;i<4;i++) {
    const file=normalizeTorrent(bencode.encode({comment:'PRIVATE',announce:'https://example.org/PRIVATE',info:{
      name:'sample-'+i,length:3,private:1,'piece length':16,pieces:Buffer.alloc(20,i),
    }}));
    hashes.push(file.infoHash);
    await a.site.insert(torrents).values({id:'local'+i,infoHash:file.infoHash,torrentData:file.data,
      isApproved:true,uploaderId:'owner',categoryId:'lab',name:'Private description',size:3});
  }
  for (const [keeper,outgoing,incoming] of [[b,ab,ba],[c,ac,ca]] as const) {
    for (const [s,peer] of [[a,outgoing],[keeper,incoming]] as const) {
      await changePolicy(s.site,[peer],{action:'activate',id:peer.id,generation:null,
        exports:s===a?['lab']:[],destination:s===a?null:'lab'});
    }
    assert(await checkPartner(a.site,outgoing,await current(a,outgoing.id),(_,q)=>serve(keeper.site,incoming.id,q)));
    assert(await checkPartner(keeper.site,incoming,await current(keeper,incoming.id),(_,q)=>serve(a.site,outgoing.id,q)));
    assert(await pull(keeper.site,incoming,await current(keeper,incoming.id),(_,q)=>serve(a.site,outgoing.id,q)));
    await keeper.site.update(torrents).set({isApproved:true});
  }
  const groups=[{operator:'one',zone:'east'},{operator:'two',zone:'west'}];
  assert.equal(await protectionAlert(b.site),false); // Imports are not local offers.
  const issue={action:'issue',groups,keepers:[kb,kc],links:[ab.id,ac.id],hashes:hashes.slice(0,3),waitHours:1,days:2,confirm:true};
  await assert.rejects(a.run({...issue,keepers:[kb,kb]}));
  const grant=grantSchema.parse((await a.run(issue)).artifact);
  const id=grant.body.id;
  const hold={action:'hold',grant,pin,link:ba.id,confirm:true};
  await assert.rejects(b.run({...hold,pin:other}));
  await assert.rejects(b.run({...hold,grant:{...grant,body:{...grant.body,waitHours:5}}}));
  await assert.rejects(d.run(hold));
  assert.equal((await b.run(hold)).report?.length,3);
  assert.equal((await c.run({...hold,link:ca.id})).report?.length,3);
  const protect=(s:typeof a,cmd:unknown)=>storage(s.site,s.secret,protectionSchema.parse(cmd));
  const read=(key:string)=>locked(a.site,tx=>progress(tx,key));
  const audit=async (key:string,slot:number,fail=false)=>{
    const [keeper,outgoing,incoming]=slot===0?[b,ab,ba] as const:[c,ac,ca] as const;
    await due(a.site,outgoing.id);
    await a.site.update(schema.federationWatches).set({due:new Date(0)})
      .where(eq(schema.federationWatches.id,key+':'+slot));
    const lease=await acquire(a.site,await current(a,outgoing.id));
    assert(lease);
    try {
      await auditCustody(a.site,outgoing,lease,async(_,q)=>{
        assert(q.action==='custody' && q.id===key);
        if (fail) throw new Error('offline');
        return answerChallenge(keeper.site,keeper.secret,incoming.id,q);
      });
    } finally { await release(a.site,lease); }
  };
  assert(await protectionAlert(a.site));
  await due(a.site,ab.id);
  const actions:string[]=[];
  await synchronize(a.site,ab,await current(a,ab.id),async(_,q)=>{
    actions.push(q.action);
    return q.action==='custody'?answerChallenge(b.site,b.secret,ba.id,q):serve(b.site,ba.id,q);
  },()=>{});
  assert.deepEqual(actions,['canary','custody']);
  await audit(id,1,true);
  assert.equal((await read(id)).results[0].state,'waiting');
  assert.equal((await read(id)).results[0].confirmed,null);
  await audit(id,1);
  assert((await read(id)).results.every(r=>r.state==='verified' && r.confirmed && r.revision===r.previous));
  assert(await protectionAlert(a.site)); // Fourth publication has no mandate.
  const list=(filter:'all'|'lost'|'stale'|'changed'|'untracked'='all',search='',after:{hash:string,id:string}|null=null)=>
    monitorPage(a.site,{action:'list',filter,search,after});
  const summary=await list();
  assert(summary && summary.verified===3 && summary.total===4 && summary.attention===1);
  assert.equal((await list('untracked'))?.rows[0].hash,hashes[3]);
  for (const secret of [pin,kb,'PRIVATE','private-account']) assert(!JSON.stringify(summary).includes(secret));
  const unknown=randomUUID();
  assert.deepEqual(await queueChecks(a.site,[id,unknown]),{queued:[id],refused:[unknown]});
  assert.equal((await list('all',id))?.verified,3);
  assert((await current(b,ba.id)).receivedBytes>0);
  assert((await current(b,ba.id)).scanAt);
  const detail=await protect(a,{action:'status',focus:id,page:0});
  assert.deepEqual(detail.reports?.map(report=>report.id),[id]);
  await a.site.update(torrents).set({isActive:false}).where(eq(torrents.infoHash,hashes[3]));
  assert.equal(await protectionAlert(a.site),false);
  await a.site.update(torrents).set({isActive:true}).where(eq(torrents.infoHash,hashes[3]));
  assert((await current(a,ab.id)).sentBytes>0);
  // Keep the links valid in this clock-only fixture to isolate receipt expiry.
  const snapshot=await a.site.select().from(links);
  Date.now=()=>clock()+24*HOUR+1000;
  await a.site.update(links).set({canaryUntil:new Date(Date.now()+60_000)});
  assert.equal((await list('stale'))?.rows.length,3);
  const aged=await read(id);
  assert(aged.results.every(r=>r.state==='lost' && r.copies===0 && r.confirmed));
  Date.now=clock;
  for (const link of snapshot) await a.site.update(links).set({canaryUntil:link.canaryUntil}).where(eq(links.id,link.id));
  const [backup]=await c.site.select().from(torrents).where(eq(torrents.infoHash,hashes[0]));
  await c.site.update(torrents).set({torrentData:null}).where(eq(torrents.id,backup.id));
  await audit(id,1);
  const loss=await read(id);
  assert.equal((await list('lost'))?.rows[0].copies,1);
  assert.equal(loss.results[0].state,'lost');
  assert(await protectionAlert(a.site));
  assert(loss.results[0].confirmed && loss.results[0].copies===1);
  assert.equal(loss.results[1].state,'verified');
  await c.site.update(torrents).set({torrentData:backup.torrentData}).where(eq(torrents.id,backup.id));
  await audit(id,1);
  assert.equal((await read(id)).results[0].state,'verified');
  await a.site.update(schema.federationWatches).set({operator:'one'}).where(eq(schema.federationWatches.slot,1));
  assert.equal((await read(id)).results[0].state,'shared');
  assert.equal((await list('all',id))?.rows[0].state,'shared');
  assert.deepEqual((await queueChecks(a.site,[id]))?.refused,[id]);
  await a.site.update(schema.federationWatches).set({operator:'two'}).where(eq(schema.federationWatches.slot,1));
  console.log('OK loss before and after confirmation, read-back from disk, independent operators and recovery');

  const pending=async (index:number)=>{
    const file=normalizeTorrent(bencode.encode({info:{
      name:'strict-'+index,length:4,private:1,'piece length':16,pieces:Buffer.alloc(20,index),
    }}));
    await a.site.insert(torrents).values({id:'pending'+index,infoHash:file.infoHash,torrentData:file.data,
      isApproved:false,uploaderId:'owner',categoryId:'lab',name:'Strict',size:4});
    return file.infoHash;
  };
  const strictHash=await pending(5);
  const seal={action:'seal',hash:strictHash,groups,keepers:[kb,kc],links:[ab.id,ac.id],days:2,confirm:true};
  await assert.rejects(protect(a,{...seal,groups:[groups[0],groups[0]]}));
  const packets=(await protect(a,seal)).packets!.map(p=>depositSchema.parse(p));
  const vaultId=packets[0].grant.body.id;
  const repeated=await protect(a,seal);
  assert.equal(depositSchema.parse(repeated.packets![0]).grant.body.id,vaultId);
  await assert.rejects(protect(a,{...seal,links:[ac.id,ab.id]}));
  const publish={action:'publish',id:vaultId,confirm:true};
  const deposit={action:'deposit',pin,packet:packets[0],link:ba.id,confirm:true};
  await assert.rejects(b.run({...hold,grant:packets[0].grant}));
  await assert.rejects(protect(c,{...deposit,link:ca.id}));
  const beforeDeposit=(await capacityReport(b.site))!.used;
  await protect(b,deposit);
  assert((await capacityReport(b.site))!.used>beforeDeposit);
  await audit(vaultId,0);
  await audit(vaultId,1,true);
  await assert.rejects(protect(a,publish));
  const ordinary=await pending(6);
  const approved=await a.site.update(torrents).set({isApproved:true}).where(eq(torrents.isApproved,false)).returning({hash:torrents.infoHash});
  assert.deepEqual(approved,[{hash:ordinary}]);
  assert.equal((await a.site.select().from(schema.federationOutbox).where(eq(schema.federationOutbox.infoHash,strictHash))).length,0);
  await protect(c,{...deposit,packet:packets[1],link:ca.id});
  await c.site.update(schema.federationVault).set({packet:'damaged'}).where(eq(schema.federationVault.id,vaultId));
  await audit(vaultId,1);
  await assert.rejects(protect(a,publish));
  await protect(c,{...deposit,packet:packets[1],link:ca.id});
  await audit(vaultId,1);
  assert((await protect(a,publish)).published);
  await assert.rejects(protect(a,publish));
  assert.equal((await a.site.select().from(schema.federationOutbox).where(eq(schema.federationOutbox.infoHash,strictHash))).length,2);
  assert.equal((await b.site.select().from(torrents).where(eq(torrents.infoHash,strictHash))).length,0);
  await protect(a,{action:'cancel',id:vaultId,confirm:true});
  assert.equal((await read(vaultId)).results[0].state,'withdrawn');
  await audit(vaultId,0);
  await audit(vaultId,1);
  assert.equal((await read(vaultId)).acknowledgements,2);
  assert.deepEqual((await list('all',strictHash))?.rows.map(r=>r.state).sort(),['closed','untracked']);
  assert.deepEqual((await queueChecks(a.site,[vaultId]))?.refused,[vaultId]);
  assert(await protectionAlert(a.site)); // Other untracked publications remain.
  await assert.rejects(protect(b,deposit));
  assert.equal((await b.site.select().from(schema.federationVault))[0].packet,null);
  assert.equal((await capacityReport(b.site))!.used,beforeDeposit);
  console.log('OK private pre-publication deposits, strict isolation, second-site outage, corrupted ciphertext, atomic publication and withdrawal acknowledgements');

  const illustrated={...seal,hash:await pending(7),illustrated:true};
  const poster='poster-1234567890abcdef.webp';
  const shot='shot-'+randomUUID()+'.webp';
  const picture=await sharp({create:{width:64,height:48,channels:3,background:'#124567'}})
    .withMetadata({exif:{IFD0:{Copyright:'PRIVATE-CAMERA'}}}).webp().toBuffer();
  const frame=await sharp({create:{width:80,height:52,channels:3,background:'#345678'}}).webp().toBuffer();
  await assert.rejects(protect(a,illustrated));
  await a.site.update(torrents).set({poster,description:'PRIVATE-TEXT [img]/uploads/'+shot+'[/img]'})
    .where(eq(torrents.id,'pending7'));
  await a.site.insert(schema.uploads).values({name:poster,data:picture,contentType:'image/webp'});
  await assert.rejects(protect(a,illustrated)); // Referenced screenshot absent.
  const capture={name:shot,torrentId:'pending7',data:frame};
  await a.site.insert(schema.torrentScreenshots).values(capture);
  const [west,east]=(await protect(a,illustrated)).packets!.map(p=>depositSchema.parse(p));
  assert(west && east);
  const artworkId=west.grant.body.id;
  const assets=west.grant.body.items[0]!.artwork!.images;
  assert.deepEqual(assets.map(asset=>asset.slot),['poster','shot-1']);
  await assert.rejects(protect(a,{...illustrated,illustrated:false}));
  await assert.rejects(b.run({...hold,grant:west.grant}));
  const releaseArt={...publish,id:artworkId};
  const keepWest={...deposit,packet:west};
  const keepEast={...deposit,packet:east,link:ca.id};
  const origin=await locked(a.site,tx=>identityAt(tx,a.secret));
  const keeper=await locked(c.site,tx=>identityAt(tx,c.secret));
  const route=storageDecision(east.grant);
  const raw=openShipment(keeper,route,east.shipment,[pin]).objects[0]!.bytes;
  for (const hidden of [poster,shot,'PRIVATE-TEXT','PRIVATE-CAMERA']) {
    assert(!raw.includes(hidden) && !JSON.stringify(west).includes(hidden));
  }
  // A genuinely signed and encrypted envelope missing only its last image.
  const truncated=raw.subarray(0,raw.length-assets[1]!.bytes);
  const broken=pack(origin,route,kc,[illustrated.hash],[truncated.toString('base64')]);
  await assert.rejects(protect(c,{...keepEast,packet:{...east,shipment:broken}}));
  await protect(b,keepWest);
  await audit(artworkId,0);
  await assert.rejects(protect(a,releaseArt));
  await protect(c,keepEast);
  await audit(artworkId,1);
  assert.equal((await read(artworkId)).results[0].state,'verified');
  assert.equal((await list('verified',artworkId))?.rows[0]?.illustrated,true);
  await c.site.update(schema.federationVault).set({packet:JSON.stringify(broken)})
    .where(eq(schema.federationVault.id,artworkId));
  await audit(artworkId,1);
  const lost=(await read(artworkId)).results[0];
  assert(lost.state==='lost' && lost.copies===1 && lost.confirmed);
  await assert.rejects(protect(a,releaseArt));
  await protect(c,keepEast);
  await audit(artworkId,1);
  assert.equal((await read(artworkId)).results[0].state,'verified');
  await a.site.delete(schema.torrentScreenshots).where(eq(schema.torrentScreenshots.name,shot));
  assert.equal((await list('all',artworkId))?.verified,0);
  assert.equal((await read(artworkId)).results[0].state,'changed');
  await assert.rejects(protect(a,releaseArt));
  await a.site.insert(schema.torrentScreenshots).values(capture);
  await audit(artworkId,0);
  await a.site.update(schema.uploads).set({data:frame}).where(eq(schema.uploads.name,poster));
  assert.equal((await list('all',artworkId))?.verified,0);
  await assert.rejects(protect(a,releaseArt));
  await a.site.update(schema.uploads).set({data:picture}).where(eq(schema.uploads.name,poster));
  await audit(artworkId,1);
  assert((await protect(a,releaseArt)).published);
  await protect(a,{action:'cancel',id:artworkId,confirm:true});
  await audit(artworkId,0);
  await audit(artworkId,1);
  assert.equal((await read(artworkId)).acknowledgements,2);
  console.log('OK illustrated escrow, two images, no metadata leaks, signed partial copy rejected, loss, repair, local edits, publication and withdrawal');

  const changed=hashes[2];
  await a.site.update(torrents).set({isActive:false}).where(eq(torrents.infoHash,changed));
  await a.site.update(torrents).set({isActive:true}).where(eq(torrents.infoHash,changed));
  assert(await protectionAlert(a.site));
  const edited=(await read(id)).results[2];
  assert.equal(edited.state,'changed');
  assert(edited.previous && edited.revision && edited.revision!==edited.previous);
  assert.equal((await list('changed',changed))?.rows[0].hash,changed);
  for (let i=20;i<32;i++) await pending(i);
  await a.site.update(torrents).set({isApproved:true}).where(eq(torrents.isApproved,false));
  const first=await list('all','sTrIcT');
  assert(first?.next && first.rows.length===10);
  const second=await list('all','sTrIcT',first.next);
  assert(second && !second.next && second.rows.length>0);
  assert.equal(new Set([...first.rows,...second.rows].map(row=>row.hash+row.id)).size,first.total);
  assert.equal((await list('all','%'))?.rows.length,0);
  console.log('OK republished offer, monitor filters, cursor, local-only results and partial rechecks');
  const incident={action:'incident',id,confirm:true};
  await assert.rejects(b.run(incident));
  const beforePause=await current(a,ab.id);
  await a.site.update(links).set({state:'quarantined',canaryUntil:null}).where(eq(links.id,ab.id));
  assert.deepEqual((await queueChecks(a.site,[id]))?.refused,[id]);
  assert.equal((await current(a,ab.id)).state,'quarantined');
  assert.equal((await list('all',id))?.verified,0);
  await a.site.update(links).set({state:'active',canaryUntil:beforePause.canaryUntil}).where(eq(links.id,ab.id));
  await a.client.end();
  // This frozen database predates every successor decision and withdrawal.
  // Keep the stale copy inaccessible during the entire recovery exercise.
  await b.client.unsafe('create database lab_before template lab_a allow_connections false');
  await b.client.unsafe('alter database lab_a allow_connections false');
  for (const [s,peer] of [[b,ba],[c,ca]] as const) {
    assert.equal(await checkPartner(s.site,peer,await current(s,peer.id),async()=>({valid:false})),false);
    await s.run(incident);
  }
  const decision={action:'approve',id,targets:[kd,ke],hashes:hashes.slice(0,2),confirm:true};
  await assert.rejects(b.run(decision));
  Date.now=()=>clock()+HOUR+1000;
  await c.site.update(torrents).set({torrentData:Buffer.from('damaged')}).where(eq(torrents.infoHash,hashes[2]));
  const review=await c.run({action:'inspect',id});
  assert.equal(review.report?.[2].reason,'conflict');
  await assert.rejects(c.run({...decision,hashes:hashes.slice(0,3)}));
  await assert.rejects(b.run({...decision,targets:[kd,kd]}));
  await assert.rejects(b.run({...decision,hashes:[hashes[3]]}));
  // Both keepers sign a different choice. Only the higher key can follow.
  const [lead,follower]=kb<kc?[b,c] as const:[c,b] as const;
  const opposite={...decision,targets:[ke,kd]};
  const first1=approvalSchema.parse((await lead.run(decision)).artifact);
  const second1=approvalSchema.parse((await follower.run(opposite)).artifact);
  await assert.rejects(lead.run({action:'deliver',id,approvals:[first1,second1],to:kd,hashes:[hashes[0]],confirm:true}));
  await assert.rejects(follower.run(decision));
  const follow={action:'align',id,approval:first1,confirm:true};
  await assert.rejects(lead.run({...follow,approval:second1}));
  await assert.rejects(follower.run({...follow,approval:second1}));
  await assert.rejects(follower.run({...follow,approval:{...first1,signature:second1.signature}}));
  await assert.rejects(d.run(follow));
  // A decision shared with a third keeper could still be completed elsewhere.
  const foreign={...grant,body:{...grant.body,id:randomUUID(),keepers:[kb,kd]}};
  await follower.site.insert(schema.successionCases).values({id:'foreign',mandate:JSON.stringify(foreign),decision:'{}'});
  await assert.rejects(follower.run(follow));
  await follower.site.delete(schema.successionCases).where(eq(schema.successionCases.id,'foreign'));
  assert.deepEqual((await follower.run(follow)).decision?.targets,[kd,ke]);
  await assert.rejects(follower.run(opposite));
  await assert.rejects(lead.run(opposite));
  console.log('OK conflicting signed choices, only the higher key follows, no swap and no third keeper');
  const left=approvalSchema.parse((await b.run(decision)).artifact);
  const right=approvalSchema.parse((await c.run(decision)).artifact);
  await assert.rejects(b.run({...decision,targets:[kd,other]}));
  const again=approvalSchema.parse((await b.run(decision)).artifact);
  const delivery={action:'deliver',id,approvals:[left,right],to:kd,hashes:[hashes[0]],confirm:true};
  await assert.rejects(b.run({...delivery,approvals:[left,again]}));
  await assert.rejects(b.run({...delivery,hashes:[hashes[3]]}));
  await assert.rejects(b.run({...delivery,to:other}));
  console.log('OK A offline, different keepers required, frozen seats, wait period, unmandated and damaged releases excluded');
  await capacityReport(b.site,{policy:{...defaults,restore:0},revision:0});
  await assert.rejects(b.run(delivery),Overloaded);
  assert((await capacityReport(b.site))!.output.delayed>0);
  await capacityReport(b.site,{policy:defaults,revision:1});
  let sample;
  for (const [target,to] of [[d,kd],[e,ke]] as const) {
    for (const [i,keeper] of [b,c].entries()) {
      const packet=packetSchema.parse((await keeper.run({...delivery,to,hashes:[hashes[i]]})).artifact);
      if (target===d) sample=packet;
      assert(!JSON.stringify(packet).includes('PRIVATE'));
      const simulation={action:'simulate',pin,packet};
      await assert.rejects((target===d?e:d).run(simulation));
      assert.equal((await target.run(simulation)).report?.[0].reason,'eligible');
      assert.equal((await target.site.select().from(torrents)).length,i);
      const receive={...simulation,action:'receive',destination:'lab',confirm:true};
      if (target===d && i===0) {
        await capacityReport(d.site,{policy:{...defaults,disk:0},revision:0});
        await assert.rejects(target.run(receive),Overloaded);
        assert.equal((await d.site.select().from(torrents)).length,0);
        assert.equal((await d.site.select().from(schema.successionCases)).length,0);
        assert.equal((await capacityReport(d.site))!.used,0);
        await capacityReport(d.site,{policy:defaults,revision:1});
        console.log('OK reconstruction disabled independently, disk limit rolls back listings, seats and proofs');
      }
      assert.equal((await target.run(receive)).accepted,1);
      assert.equal((await target.run(receive)).accepted,0);
    }
    const rows=await target.site.select().from(torrents);
    assert.deepEqual(rows.map(r=>r.infoHash).sort(),hashes.slice(0,2).sort());
    assert(rows.every(r=>!r.isApproved && !r.uploaderId && !r.torrentData?.includes('PRIVATE')));
    assert.equal((await target.site.select().from(schema.users)).length,0);
    const [proof]=await target.site.select().from(schema.successionCases);
    assert.equal(JSON.parse(proof.mandate).body.origin,pin);
    assert.equal(JSON.parse(proof.evidence).length,2);
    await assert.rejects(target.run(decision));
    await target.site.update(torrents).set({isApproved:true});
    // Leaving the federation keeps these copies, so it must not announce a loss.
    assert.equal((await withdrawalImpact(target.site)).all,0);
  }
  console.log('OK D and E imported only the agreed set once with two proofs, zero accounts, no automatic approval or delegation');
  Date.now=()=>clock()+3*HOUR;
  await assert.rejects(d.run({action:'simulate',pin,packet:sample}));
  Date.now=()=>clock()+HOUR+2000;
  await b.client.unsafe('alter database lab_a allow_connections true');
  const restored=postgres(url);
  try {
    const origin=drizzle(restored,{schema});
    const link=await current(b,ba.id);
    assert.equal(link.state,'quarantined');
    const proof=clearance(await serve(origin,ab.id,{action:'canary'}));
    assert(proof);
    assert.equal(await changePolicy(b.site,[ba],{action:'resume',id:ba.id,generation:link.generation,
      exports:[],destination:'missing-category'},proof),null);
    assert((await b.site.select().from(schema.successionCases))[0]?.incidentAt);
    await changePolicy(b.site,[ba],{action:'resume',id:ba.id,generation:link.generation,
      exports:[],destination:'lab'},proof);
    assert.equal((await current(b,ba.id)).state,'active');
    assert.equal((await b.site.select().from(schema.successionCases))[0]?.incidentAt,null);
    await assert.rejects(b.run(decision));
    assert.equal(await checkPartner(b.site,ba,await current(b,ba.id),async()=>({valid:false})),false);
    await assert.rejects(b.run(decision));
    await b.run(incident);
    await assert.rejects(b.run(decision));
    const revoked=await succession(origin,a.secret,{action:'withdraw',id,confirm:true});
    assert(revoked.artifact);
    const report=await locked(origin,tx=>progress(tx,id));
    assert(report.results.every(row=>row.state==='withdrawn' && row.copies===0));
    assert((await d.site.select().from(torrents)).every(r=>r.isApproved && r.isActive));
    console.log('OK manual return resets closure and waiting period, origin can revoke without overwriting local moderation');
  } finally {
    await restored.end();
  }
  assert.equal((await d.run({action:'simulate',pin,packet:sample})).report?.[0].reason,'existing');
  const [localStatement]=await d.site.delete(schema.settings).where(eq(schema.settings.key,'warrant_canary')).returning();
  assert(localStatement);
  await assert.rejects(d.run({action:'simulate',pin,packet:sample}));
  const notice=await b.run({action:'withdraw',id,confirm:true});
  assert(notice.artifact && typeof notice.artifact==='object');
  await assert.rejects(b.run(decision));
  for (const s of [c,d,e]) {
    const apply={action:'notice',pin,...notice.artifact,confirm:true};
    await s.run(apply);
    await s.run(apply);
  }
  await d.site.insert(schema.settings).values(localStatement);
  const closed=await d.run({action:'inspect',id});
  assert.equal(closed.report?.[0].reason,'withdrawn');
  await assert.rejects(d.run({action:'receive',pin,packet:sample,destination:'lab',confirm:true}));
  await assert.rejects(c.run(delivery));
  assert((await d.site.select().from(torrents)).every(r=>!r.isActive));
  assert((await e.site.select().from(torrents)).every(r=>!r.isActive));
  console.log('OK expired approvals denied, signed withdrawal applied on both recipients even without a local canary, replay blocked');

  await b.client.unsafe('alter database lab_a allow_connections false');
  await b.client.unsafe('alter database lab_before allow_connections true');
  const staleClient=postgres(url.replace(/lab_a$/,'lab_before'));
  try {
    const stale=drizzle(staleClient,{schema});
    const oldIdentity=await succession(stale,a.secret,{action:'identity'});
    assert.equal(oldIdentity.publicKey,pin);
    const [old]=await stale.select().from(schema.successionCases).where(eq(schema.successionCases.id,id));
    assert(old && !old.withdrawal);
    const valid=await serve(stale,ab.id,{action:'canary'});
    assert(clearance(valid));
    // The old identity and its still-current canary cannot lift quarantine.
    for (const [keeper,peer] of [[b,ba],[c,ca]] as const) {
      assert.equal(await checkPartner(keeper.site,peer,await current(keeper,peer.id),async()=>valid),false);
      assert.equal((await current(keeper,peer.id)).state,'quarantined');
      assert((await keeper.run({action:'inspect',id})).report?.every(row=>row.reason==='withdrawn'));
      await assert.rejects(keeper.run(decision));
    }
    for (const successor of [d,e]) {
      assert((await successor.site.select().from(torrents)).every(row=>!row.isActive));
    }
    console.log('OK restored pre-withdrawal database with the original identity cannot revive a revoked case');
  } finally { await staleClient.end(); }
} finally {
  Date.now=clock;
  await Promise.all(sites.map(s=>s.client.end()));
}
