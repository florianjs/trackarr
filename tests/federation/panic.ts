import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import type { Page } from './playwright';
import bencode from 'bencode';
import { eq } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/postgres-js';
import postgres from 'postgres';
import * as schema from '../../server/db/schema';
import { clearance, localCanary } from '../../server/federation/canary';
import { serve, serveCopies } from '../../server/federation/catalog';
import { changePolicy } from '../../server/federation/management';
import { newSiteKey, openSite } from '../../server/federation/successionProof';
import { changePairing, pendingInvites } from '../../server/federation/pairing';
import { catalogCopy, parsePartners, type Partner, type Query } from '../../server/federation/protocol';
import { changeWatch, collectSources } from '../../server/utils/sourceWatch';
import { normalizeTorrent } from '../../server/utils/torrentFile';
import { checkPartner, pull } from './manual';

const marker = 'private-' + randomBytes(12).toString('hex');
const panicPassword = 'RecoveryLab123!';
const forbidden = [marker, panicPassword];
export function checkRedaction(text: string, context: string) {
  for (const secret of forbidden) {
    for (const value of [secret, Buffer.from(secret).toString('hex'), Buffer.from(secret).toString('base64')]) {
      assert(!text.includes(value), 'Sensitive fixture found in ' + context);
    }
  }
}

export async function exercisePanic(page: Page, base: string, url: string, appSecret: string) {
  assert.match(url, /^postgres:\/\/postgres:[a-f0-9]{48}@127\.0\.0\.1:\d+\/lab_a$/);
  assert.match(base, /^https:\/\/127\.0\.0\.1:\d+$/);
  const local = postgres(url.replace(/lab_a$/, 'lab_web'));
  const other = postgres(url);
  const a = drizzle(local, { schema }), b = drizzle(other, { schema });
  const { federationLinks: links, torrents, federationOutbox: offers } = schema;
  const peer = (name:string, key = 'ab') => parsePartners(name+'.example@8.8.8.8@'+key.repeat(32))[0]!;
  const toB = peer('b'), toA = peer('a'), gone = peer('gone','cd');
  const current = async (site:typeof a, p:Partner) =>
    (await site.select().from(links).where(eq(links.id,p.id)))[0]!;
  const publish = async () => {
    const response = await page.request.put(base+'/api/admin/canary',{data:{statement:marker,validDays:1}});
    assert.equal(response.status(),200);
  };
  const emergency = async (action:'encrypt'|'restore') => {
    const response = await page.request.post(base+'/api/admin/panic/'+action,{
      data:{panicPassword,...(action==='encrypt' ? {confirm:'ENCRYPT_ALL_DATA'} : {})},
    });
    checkRedaction(await response.text(),action);
    assert.equal(response.status(),200,action);
    assert.equal((await a.select().from(schema.panicState))[0]?.isEncrypted,action==='encrypt');
  };
  const policy = {exports:['lab'],destination:'lab'};
  const send = (target:Partner, query:Query) => target===toB ? serve(b,toA.id,query) : serve(a,toB.id,query);
  const listing = {action:'list',after:'',check:[]} satisfies Query;
  const journal = () => a.select().from(offers).orderBy(offers.linkId);
  const file = (name:string) => normalizeTorrent(bencode.encode({info:{
    name,private:1,length:3,'piece length':16384,pieces:Buffer.alloc(20,1),
  }}));
  const outgoing = file(marker), incoming = file('incoming');
  const imported = () => a.select().from(torrents).where(eq(torrents.infoHash,incoming.infoHash));
  const assertStopped = async () => {
    assert.equal((await current(a,toB)).state,'quarantined');
    assert.equal((await current(a,gone)).state,'revoked');
    assert.equal(await localCanary(a),null);
    assert.equal((await a.select().from(schema.sourceWatch)).length,0);
    await collectSources(a,{
      status:async()=>assert.fail('stale source tracker poll'),
      counts:async()=>assert.fail('stale source readings'),
    });
  };
  try {
    await publish();
    const epoch = (await localCanary(a))!.epoch;
    await b.insert(schema.settings).values({key:'warrant_canary',value:JSON.stringify({
      epoch:'remote',statement:'Lab',publishedAt:new Date().toISOString(),validDays:1,
    })});
    await b.insert(schema.users).values({id:'owner',username:'owner',passkey:'owner'});
    for (const [site,copy] of [[a,outgoing],[b,incoming]] as const) {
      const [user] = await site.select().from(schema.users);
      await site.insert(schema.categories).values({id:'lab',name:'Lab',slug:'lab'});
      await site.insert(torrents).values({id:'local',uploaderId:user!.id,categoryId:'lab',size:3,isApproved:true,
        infoHash:copy.infoHash,name:marker,description:marker,torrentData:copy.data});
    }
    for (const [site,target] of [[a,toB],[a,gone],[b,toA]] as const) {
      assert.equal(await changePolicy(site,[target],{...policy,id:target.id,generation:null,action:'activate'}),false);
    }
    await changePolicy(a,[gone],{...policy,id:gone.id,generation:(await current(a,gone)).generation,action:'revoke'});
    assert(await checkPartner(a,toB,await current(a,toB),send));
    assert(await checkPartner(b,toA,await current(b,toA),send));
    assert(await changePairing(a,appSecret,[],{action:'invite',from:'a.example',to:'c.example',address:'203.0.113.8'}));
    const [invite] = await pendingInvites(a,appSecret);
    assert(invite?.code);
    forbidden.push(invite.code);
    await a.insert(schema.federationWatches).values({id:'watch',caseId:'case',linkId:toB.id,
      slot:0,operator:marker,zone:marker+'-zone',due:new Date()});
    const siteKey = newSiteKey(appSecret);
    await a.insert(schema.successionIdentity).values({id:1,...siteKey});
    const identity = async () => (await a.select().from(schema.successionIdentity))[0]!;
    assert(await changeWatch(a,{action:'toggle',enable:true}));
    await a.insert(schema.sourceWatch).values({torrentId:'local',measured:Date.now(),history:'000',
      completed:0,alert:true,callUntil:Date.now()+86400000});
    const old = await current(a,toB);
    const before = await journal();
    assert(before.some(entry=>entry.offered && entry.linkId===toB.id));

    // Hold a real incoming response until after manual recovery. Trigger panic
    // inside the outgoing validation window, outside both database locks.
    let triggered = false;
    const committed = await pull(a,toB,old,async (target,query) => {
      const reply = await send(target,query);
      if (query.action!=='get') return reply;
      assert(Array.isArray(reply) && reply[0]?.data);
      assert((await current(a,toB)).leaseToken);
      let encryption: Promise<void> | undefined;
      const batch = serveCopies(a,toB.id,{action:'get',hashes:[outgoing.infoHash],versioned:true},async (bytes,hash) => {
        const copy = catalogCopy(bytes,hash);
        encryption = emergency('encrypt');
        await encryption;
        return copy;
      });
      // serveCopies deliberately absorbs errors from the validator. Verify
      // the HTTP result independently even if the transfer fails closed.
      const error = await batch.catch((e:unknown)=>e);
      assert(encryption);
      await encryption;
      assert(error instanceof Error && error.message==='Federation locked');
      triggered = true;
      await assertStopped();
      const suspended = await current(a,toB);
      assert.notEqual(suspended.generation,old.generation);
      assert.equal(suspended.leaseToken,null);
      assert.equal(suspended.remoteEpoch,null);
      assert.deepEqual(await journal(),before);
      assert.deepEqual(await imported(),[]);
      assert.deepEqual(await serve(a,toB.id,{action:'canary'}),{valid:false});
      assert.equal(await checkPartner(b,toA,await current(b,toA),send),false);
      assert.equal((await current(b,toA)).state,'quarantined');
      await assert.rejects(serve(a,toB.id,{...listing}),/^Error: Federation locked$/);
      assert.equal(await pull(a,toB,old,async()=>assert.fail('stale contact')),false);
      assert.equal((await a.select().from(schema.federationInvitations)).length,0);
      assert.equal(await changeWatch(a,{action:'toggle',enable:true}),false);
      // The application secret alone no longer opens deposits held for partners.
      const locked = await identity();
      assert.equal(locked.publicKey,siteKey.publicKey);
      assert(!locked.sealed.includes(siteKey.sealed));
      assert.throws(()=>openSite(locked,appSecret));
      const tables = await local`select tablename from pg_tables where schemaname='public' and
        (tablename ~ '^(federation_|succession_)' or tablename in ('source_watch','settings','admin_actions','torrents'))`;
      assert(tables.some(row=>row.tablename==='federation_watches'));
      for (const {tablename} of tables) {
        const rows = await local`select to_jsonb(t)::text as data from ${local(tablename)} t`;
        for (const row of rows) checkRedaction(row.data,tablename);
      }
      console.log('OK interrupted export, revoked lease, remote quarantine, redaction across',tables.length,'tables');

      // Simulate an older run which stored unencrypted custody labels.
      await a.insert(schema.federationWatches).values({id:'legacy',caseId:'case',linkId:gone.id,
        slot:1,operator:'old-operator',zone:'',due:new Date()});
      await emergency('restore');
      await assertStopped();
      assert.deepEqual(await journal(),before);
      assert.equal(openSite(await identity(),appSecret).publicKey,siteKey.publicKey);
      const [legacy,watch] = await a.select().from(schema.federationWatches).orderBy(schema.federationWatches.id);
      assert(legacy?.operator==='old-operator' && legacy.zone==='');
      assert(watch?.operator===marker && watch.zone===marker+'-zone');
      const [restored] = await a.select().from(torrents);
      assert(restored?.name===marker && restored.description===marker && outgoing.data.equals(restored.torrentData!));
      await publish();
      assert.notEqual((await localCanary(a))!.epoch,epoch);
      for (const [site,p,remote] of [[a,toB,b],[b,toA,a]] as const) {
        const link = await current(site,p);
        assert.equal(link.state,'quarantined');
        assert.equal(await serve(site,p.id,{...listing}),null);
        const resume = {...policy,id:p.id,action:'resume' as const,generation:link.generation};
        assert.equal(await changePolicy(site,[p],resume),null);
        assert.equal(await changePolicy(site,[p],resume,clearance(await localCanary(remote))!),false);
      }
      return reply;
    });
    assert(triggered && !committed);
    assert.deepEqual(await imported(),[]);
    assert.equal((await current(a,toB)).appliedPages,old.appliedPages);
    let downloads = 0;
    for (let pass=0; pass<2; pass++) {
      assert(await pull(a,toB,await current(a,toB),(p,q)=>{
        if (q.action==='get') downloads++;
        return send(p,q);
      }));
    }
    assert.equal(downloads,1);
    const rows = await imported();
    assert.equal(rows.length,1);
    assert.equal(rows[0]!.isApproved,false);
    assert.equal((await a.select().from(schema.federationSources)).length,1);
    assert.equal((await current(a,gone)).state,'revoked');
    assert.equal(await serve(a,gone.id,{...listing}),null);
    console.log('OK manual bilateral recovery, stale import rejected, one pending copy after two passes, revocation preserved');
  } finally { await Promise.all([local.end(),other.end()]); }
}
