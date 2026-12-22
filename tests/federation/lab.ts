import assert from 'node:assert/strict';
import { randomBytes, createHash } from 'node:crypto';
import { consentMatrix } from './consent';
import { changePairing, incomingPeer, loadPeers, pendingInvites } from '../../server/federation/pairing';
import { readFileSync } from 'node:fs';
import { drizzle } from 'drizzle-orm/postgres-js';
import { and, eq } from 'drizzle-orm';
import postgres from 'postgres';
import bencode from 'bencode';
import * as schema from '../../server/db/schema';
import { MAX_TORRENT_BYTES } from '../../shared/utils/release/crossSeed';
import { normalizeTorrent } from '../../server/utils/torrentFile';
import { catalogCopy, issue, authentic, parsePartners, type Query, type Partner } from '../../server/federation/protocol';
import { clearance, localCanary, publicationEpoch } from '../../server/federation/canary';
import { checkPartner, pull } from './manual';
import { importedIds, serve, serveCopies } from '../../server/federation/catalog';
import { inventory, previewPage, withdrawalImpact } from '../../server/federation/preview';
import { changePolicy, overview } from '../../server/federation/management';

const url = process.env.DATABASE_URL || '';
assert.match(url, /^postgres:\/\/postgres:[a-f0-9]{48}@127\.0\.0\.1:\d+\/lab_a$/);
const clients = ['lab_a','lab_b','lab_c'].map(name => postgres(url.replace(/lab_a$/, name), { onnotice: () => {} }));
const [a,b,c] = clients.map(sql => drizzle(sql, { schema }));
const [ab,cb] = parsePartners('a.example@8.8.8.8@' + 'ab'.repeat(32) + ',c.example@8.8.8.8@' + 'cb'.repeat(32));
const [ba] = parsePartners('b.example@8.8.8.8@' + 'ab'.repeat(32));
const [bc] = parsePartners('b.example@8.8.8.8@' + 'cb'.repeat(32));
const { torrents, categories, users, federationLinks, panicState } = schema;
const policy = async (target: typeof a, peer: Partner, receive = false) => {
  assert.equal(await changePolicy(target, [peer], { action: 'activate', generation: null, id: peer.id,
    exports: ['music'], destination: receive ? 'music' : null }), false);
};
async function current(peer: Partner) {
  const [row] = await b.select().from(federationLinks).where(eq(federationLinks.id, peer.id));
  return row;
}
const send = async (peer: Partner, query: Query) => {
  const remote = peer === ab ? ba : bc;
  assert.ok(authentic(remote, issue(peer, query)));
  return serve(peer === ab ? a : c, remote.id, query);
};
const sync = async (peer: Partner) => pull(b, peer, await current(peer), send);
const hashes: string[] = [];
const publish = (site: typeof a) => site.transaction(async tx => {
  const epoch = await publicationEpoch(tx);
  const value = JSON.stringify({epoch,statement:'Lab only',publishedAt:new Date().toISOString(),validDays:1});
  await tx.insert(schema.settings).values({key:'warrant_canary',value})
    .onConflictDoUpdate({target:schema.settings.key,set:{value}});
});
const inspect = async (site: typeof a, peer: Partner, other: typeof a, remote: Partner) => {
  const [link] = await site.select().from(federationLinks).where(eq(federationLinks.id,peer.id));
  return checkPartner(site,peer,link,(_,q)=>serve(other,remote.id,q));
};
try {
  const migration = ['0041_federation','0042_federation_invitations','0043_federation_canary','0044_federation_outbox','0045_federation_sync','0046_federation_inventory','0047_federation_succession','0048_federation_protection','0049_federation_capacity','0050_federation_monitor','0051_federation_peer_consent','federation-hooks']
    .map(name => readFileSync('server/db/migrations/' + name + '.sql','utf8')).join('\n');
  for (const sql of clients) {
    await sql.unsafe(migration);
    await sql.unsafe(migration);
  }
  for (const site of [a,b,c]) {
    await site.insert(categories).values({ id: 'music', slug: 'music', name: 'Music' });
    await site.insert(users).values({ id: 'owner', username: 'owner', passkey: 'PRIVATE' });
    assert.deepEqual((await overview(site, [])).links, []);
    assert.equal(await changePolicy(site,[ba],{action:'activate',id:ba.id,generation:null,exports:['music'],destination:null}),null);
    await publish(site);
  }
  for (let i=0; i<14; i++) {
    const file = normalizeTorrent(bencode.encode({ announce: 'PRIVATE', comment: 'PRIVATE', info: {
      name: 'test-' + (i===7 ? 6 : i), length: 20, private: 1, 'piece length': 32, pieces: Buffer.alloc(20,i===7 ? 6 : i),
      ...(i===7 ? {source:'another-tracker'} : {}),
    }}));
    const hash = file.infoHash;
    const values = { id: 'local' + i, uploaderId: 'owner', name: 'custom', size: 20,
      categoryId: i===12 ? null : 'music', isApproved: i!==13, torrentData: file.data, infoHash: hash };
    hashes.push(hash);
    await a.insert(torrents).values(values);
    if (i===0) {
      await b.insert(torrents).values({...values, name:'Local edition', description:'Local copy',versionGroup:'group'});
      await b.insert(schema.torrentStats).values({infoHash:hash,seeders:9,completed:31});
    }
    if (i===1) await c.insert(torrents).values(values);
  }
  const localEdition = async () => (await b.select().from(torrents).where(eq(torrents.id,'local0')))[0];
  const beforeImport = await localEdition();
  const firstScan = await previewPage(a,{categories:['music'],after:''});
  assert.equal(firstScan?.results[0]?.valid,12);
  assert.equal(firstScan?.next,null);
  assert(!JSON.stringify(firstScan).includes('PRIVATE'));
  assert.equal((await inventory(a)).get('music')?.excluded,1);
  assert.equal((await overview(a,[])).links.length,0);
  const journal = schema.federationOutbox;
  assert.equal((await a.select().from(journal)).length,0);
  await policy(a,ba);
  assert.equal((await a.select().from(journal)).length,12);
  assert.equal(await serve(b,ab.id,{ action:'list', check:[], after:'' }),null);
  await policy(b,ab,true);
  assert.equal(await serve(a,ba.id,{action:'list',after:'',check:[]}),null);
  assert(await inspect(a,ba,b,ab));
  assert(await inspect(b,ab,a,ba));
  await sync(ab);
  await sync(ab);
  await sync(ab);
  const rows = await b.select().from(torrents);
  assert.equal(rows.length,12);
  for (const row of rows.filter(r=>r.uploaderId===null)) {
    assert.equal(row.isApproved,false);
    assert.ok(!row.torrentData?.includes('PRIVATE'));
    assert.equal(normalizeTorrent(row.torrentData!).infoHash,row.infoHash);
  }
  assert.equal(rows.filter(row=>row.uploaderId).length,1);
  assert.equal((await importedIds(b,rows)).size,11);
  assert.equal((await b.select().from(schema.seedFingerprints)).length,11);
  assert.equal((await b.select().from(schema.torrentStats)).length,12);
  assert.deepEqual(await localEdition(),beforeImport);
  assert.equal((await b.select().from(schema.federationSources).where(eq(schema.federationSources.torrentId,'local0'))).length,1);
  const fingerprints = await b.select().from(schema.seedFingerprints);
  assert.notEqual(hashes[6],hashes[7]);
  const comparable = fingerprints.filter(row=>[hashes[6],hashes[7]].includes(row.infoHash));
  assert.equal(comparable.length,2);
  assert.equal(comparable[0].fingerprint,comparable[1].fingerprint);
  assert.equal(rows.filter(row=>[hashes[6],hashes[7]].includes(row.infoHash)).length,2);
  assert.equal((await overview(b,[ab])).links[0].pending,11);
  console.log('OK standalone, guarded migration, bilateral consent, pagination, filtering, local duplicate, private metadata');
  await policy(c,bc);
  await policy(b,cb,true);
  assert(await inspect(c,bc,b,cb));
  assert(await inspect(b,cb,c,bc));
  await consentMatrix(a,b,ba,ab,cb,hashes[0]!,hashes[1]!);
  await sync(cb);
  const impact = await withdrawalImpact(b);
  assert.equal(impact.all,11);
  assert.equal(impact.byLink.get(ab.id),10);
  assert.equal(impact.byLink.get(cb.id) ?? 0,0);
  assert.equal((await inventory(b)).get('music')?.candidates,1);
  await b.update(torrents).set({ isApproved:true });
  assert.deepEqual(await serve(b,cb.id,{ action:'list',check:[],after:'' }), { hashes:[hashes[0]],withdrawn:[] });
  const [rejected] = await a.select().from(torrents).where(eq(torrents.infoHash,hashes[3]));
  await c.insert(torrents).values(rejected);
  let declined = false;
  await pull(b,cb,await current(cb),async (peer,query) => {
    const reply = await send(peer,query);
    if (query.action==='get') {
      assert(query.hashes.includes(hashes[3]));
      await b.delete(torrents).where(eq(torrents.infoHash,hashes[3]));
      declined = true;
    }
    return reply;
  });
  assert(declined);
  assert.equal((await current(cb)).skipped,1);
  assert.equal((await b.select().from(torrents).where(eq(torrents.infoHash,hashes[3]))).length,0);
  console.log('OK rejection during download prevents resurrection via another link');
  const afterRejection = await overview(b,[ab,cb]);
  assert.equal(afterRejection.hiddenOnExit,10);
  assert.equal(afterRejection.links.find(row=>row.id===ab.id)?.hiddenOnStop,9);
  assert.equal(afterRejection.links.find(row=>row.id===cb.id)?.hiddenOnStop,0);
  await sync(cb);
  await sync(ab);
  await sync(ab);
  assert.equal((await b.select().from(torrents)).length,11);
  await a.delete(torrents).where(eq(torrents.infoHash,hashes[2]));
  await sync(ab);
  const get = async (i:number) => (await b.select().from(torrents).where(eq(torrents.infoHash,hashes[i])))[0];
  assert.equal((await get(2)).isActive,false);
  assert.equal((await get(2)).isApproved,false);
  const entry = async (n:number) => (await a.select().from(journal).where(and(
    eq(journal.infoHash,hashes[n]),eq(journal.linkId,ba.id))))[0];
  assert.equal((await entry(2)).offered,false);
  assert.equal((await b.select().from(journal)).length,2); // Only the local duplicate, once per link.
  const key = eq(torrents.infoHash,hashes[13]);
  await assert.rejects(a.transaction(async tx => {
    await tx.update(torrents).set({isApproved:true}).where(key);
    assert.equal((await tx.select().from(journal).where(eq(journal.infoHash,hashes[13]))).length,1);
    assert.equal(await entry(13),undefined);
    throw new Error('forced rollback');
  }),/forced rollback/);
  assert.equal(await entry(13),undefined);
  // Disconnect the writer before any receiver has a chance to poll.
  const writer = postgres(url,{max:1});
  try { await drizzle(writer,{schema}).update(torrents).set({isApproved:true}).where(key); }
  finally { await writer.end(); }
  assert.equal((await entry(13)).offered,true);
  let interrupted = false;
  const staleCopy = await serveCopies(a,ba.id,{action:'get',hashes:[hashes[13]],versioned:true},async (bytes,hash) => {
    const copy = catalogCopy(bytes,hash);
    await a.update(torrents).set({isApproved:false}).where(key);
    interrupted = true;
    return copy;
  });
  assert(interrupted);
  assert.deepEqual(staleCopy,[{hash:hashes[13],data:null,epoch:null}]);
  assert.equal((await entry(13)).revision,2n);
  console.log('OK atomic rollback, durable approval after writer disconnect, concurrent withdrawal blocks stale copy');

  const original = await entry(4);
  await a.insert(schema.tags).values({id:'lab-tag',name:'Lab',slug:'lab'});
  await a.insert(schema.torrentTags).values({torrentId:'local4',tagId:'lab-tag'});
  await a.insert(schema.torrentScreenshots).values({torrentId:'local4',name:'lab-picture',data:Buffer.from('lab')});
  await a.update(torrents).set({name:'title updated',poster:'lab',banner:'lab'}).where(eq(torrents.id,'local4'));
  const edited = await entry(4);
  assert.equal(edited.revision,original.revision+3n);
  assert.equal(edited.epoch,original.epoch);
  await pull(b,ab,await current(ab),async (peer,query) => {
    assert.equal(query.action,'list');
    return send(peer,query);
  });
  assert.equal((await get(4)).isApproved,true);
  await a.transaction(async tx => {
    await tx.update(torrents).set({categoryId:null}).where(eq(torrents.id,'local4'));
    await tx.update(torrents).set({categoryId:'music'}).where(eq(torrents.id,'local4'));
  });
  const returned = await entry(4);
  assert.equal(returned.revision,edited.revision+2n);
  assert.notEqual(returned.epoch,edited.epoch);
  await clients[0].unsafe(migration);
  assert.deepEqual(await entry(4),returned);
  await sync(ab);
  assert.equal((await get(4)).isActive,false);
  await sync(ab);
  assert.equal((await get(4)).isActive,true);
  assert.equal((await get(4)).isApproved,false);
  assert.equal((await get(5)).isApproved,true);
  console.log('OK tags, screenshots and artwork without another transfer, invisible category gap forces new moderation');

  // A timely renewal leaves the link alone. Removal followed by a new
  // publication between polls still latches B's A link, never its C link.
  const [ac] = parsePartners('a.example@8.8.8.8@' + 'ac'.repeat(32));
  const [ca] = parsePartners('c.example@8.8.8.8@' + 'ac'.repeat(32));
  await policy(c,ac);
  await policy(a,ca);
  assert(await inspect(c,ac,a,ca));
  assert(await inspect(a,ca,c,ac));
  // Removing and restoring a category for C must not break B's copy.
  const offerForC = async () => (await a.select().from(journal).where(and(
    eq(journal.infoHash,hashes[4]),eq(journal.linkId,ca.id))))[0];
  const editForC = async (exports:string[]) => {
    const [link] = await a.select().from(federationLinks).where(eq(federationLinks.id,ca.id));
    assert.equal(await changePolicy(a,[ca],{action:'activate',id:ca.id,generation:link.generation,
      exports,destination:'music'}),false);
  };
  const initialC = await offerForC();
  await editForC([]);
  assert.equal((await offerForC()).offered,false);
  await editForC(['music']);
  assert.notEqual((await offerForC()).epoch,initialC.epoch);
  assert.deepEqual(await entry(4),returned);
  await clients[0].begin(async tx => {
    await tx`set local trackarr.panic_rewrite = 'on'`;
    await tx`update torrents set category_id = null where id = 'local4'`;
    await tx`update torrents set category_id = 'music' where id = 'local4'`;
  });
  assert.deepEqual(await entry(4),returned);
  console.log('OK independent export policies, panic redaction and restoration preserve the original epoch');
  // Simulate drift on C's outbound link only. The stale row must never be
  // exposed, even before the next periodic inspection.
  const onlyC = eq(journal.linkId,ca.id);
  await a.delete(journal).where(and(onlyC,eq(journal.infoHash,hashes[4])));
  await a.insert(journal).values({linkId:ca.id,infoHash:hashes[12],epoch:initialC.epoch,offered:true});
  const [policyC] = await a.select().from(federationLinks).where(eq(federationLinks.id,ca.id));
  const simulate = () => previewPage(a,{categories:['music'],after:'',policy:{id:ca.id,generation:policyC.generation}});
  assert.deepEqual((await simulate())?.drift,{missing:1,stale:1});
  assert.equal(await offerForC(),undefined);
  const hidden = await serve(a,ca.id,{action:'get',hashes:[hashes[12]]});
  assert.deepEqual(hidden,[{hash:hashes[12],data:null}]);
  assert(await inspect(a,ca,c,ac));
  assert.equal((await offerForC()).offered,true);
  assert.deepEqual((await simulate())?.drift,{missing:0,stale:0});
  assert.equal((await a.select().from(journal).where(and(onlyC,eq(journal.infoHash,hashes[12]))))[0].offered,false);
  assert.deepEqual(await entry(4),returned);
  console.log('OK reconciliation repairs missing and stale offers without expanding access');
  const before = await current(ab);
  await publish(a);
  assert(await inspect(b,ab,a,ba));
  assert.equal((await current(ab)).generation,before.generation);
  await pull(b,ab,before,async(peer,query)=>{
    const result = await send(peer,query);
    await a.delete(schema.settings).where(eq(schema.settings.key,'warrant_canary'));
    // C sees the missing statement. B sees a republication before its next poll.
    assert.equal(await inspect(c,ac,a,ca),false);
    await publish(a);
    // The next check takes over after the original worker has timed out.
    await b.update(federationLinks).set({leaseUntil:new Date(0)}).where(eq(federationLinks.id,ab.id));
    assert.equal(await inspect(b,ab,a,ba),false);
    return result;
  });
  const targets = await c.select().from(federationLinks);
  assert.equal(targets.find(row=>row.id===ac.id)?.state,'quarantined');
  assert.equal(targets.find(row=>row.id===bc.id)?.state,'active');
  assert(await inspect(c,bc,b,cb));
  assert.equal((await current(ab)).syncedAt?.getTime(),before.syncedAt?.getTime());
  const suspended = await current(ab);
  assert.equal(suspended.state,'quarantined');
  assert.notEqual(suspended.generation,before.generation);
  assert.equal((await current(cb)).state,'active');
  assert(await inspect(b,cb,c,bc));
  assert.equal(await serve(b,ab.id,{action:'list',check:[],after:''}),null);
  await pull(b,ab,before,async()=>assert.fail('stale worker'));
  assert.equal(await inspect(b,ab,a,ba),false);
  const restore = {id:ab.id,generation:suspended.generation,destination:'music',exports:['music']};
  for (const action of ['activate','pause','resume'] as const) {
    assert.equal(await changePolicy(b,[ab],{...restore,action}),null);
  }
  assert.equal(await changePolicy(b,[ab],{...restore,action:'resume'},clearance(await localCanary(a))!),false);
  assert.equal((await current(ab)).state,'active');
  assert.equal((await get(1)).isActive,true);
  const [origin] = await a.select().from(federationLinks).where(eq(federationLinks.id,ba.id));
  assert.equal(origin.state,'quarantined');
  assert.equal(await changePolicy(a,[ba],{action:'resume',id:ba.id,generation:origin.generation,
    destination:null,exports:['music']},clearance(await localCanary(b))!),false);
  console.log('OK timely renewal, hidden interruption, isolated link, no automatic or stale resume, bilateral recovery');
  await b.update(torrents).set({description:'Edited on B',versionGroup:'local-group'}).where(eq(torrents.infoHash,hashes[1]));
  const kept = await get(1);
  await b.update(schema.torrentStats).set({completed:42}).where(eq(schema.torrentStats.infoHash,hashes[1]));
  const old = await current(ab);
  await pull(b,ab,old,async (peer,query) => {
    const page = await send(peer,query);
    await changePolicy(b,[ab],{ action:'revoke',id: ab.id, generation:old.generation, destination:null,exports:[] });
    return page;
  });
  assert.equal((await get(1)).isActive,true);
  assert.equal((await get(4)).isActive,false);
  assert.deepEqual(await get(1),kept);
  assert.deepEqual(await localEdition(),beforeImport);
  const stats = await b.select().from(schema.torrentStats);
  assert.equal(stats.find(row=>row.infoHash===hashes[0])?.completed,31);
  assert.equal(stats.find(row=>row.infoHash===hashes[1])?.completed,42);
  console.log('OK compatible hashes stay separate, provenance does not overwrite local edits, ownership or statistics');
  assert.equal((await b.select().from(journal).where(eq(journal.linkId,ab.id))).length,0);
  assert.equal((await current(ab)).state,'revoked');
  assert.equal(await serve(b,ab.id,{action:'canary'}),null);
  await pull(b,ab,old,async () => assert.fail('A revoked worker must not contact the former partner'));
  assert.equal(await serve(b,ab.id,{ action:'list', check:[], after:'' }),null);
  for (let i=0; i<101; i++) {
    const file = normalizeTorrent(bencode.encode({ info: {
      name: 'queue-' + i, length: 20, private: 1, 'piece length': 32, pieces: Buffer.alloc(20,i),
    }}));
    await c.insert(torrents).values({ id:'queue'+i, name:'queue'+i, uploaderId:'owner', categoryId:'music',
      isApproved:true, infoHash:file.infoHash, torrentData:file.data, size:20 });
  }
  assert(await inspect(c,bc,b,cb));
  const readCursor = async () => (await c.select().from(federationLinks).where(eq(federationLinks.id,bc.id)))[0].journalCursor;
  assert.equal((await readCursor()).length,40);
  assert(await inspect(c,bc,b,cb));
  assert.equal(await readCursor(),'');
  const batch = await previewPage(c,{categories:['music'],after:''});
  assert.equal(batch?.results[0]?.valid,64);
  assert(batch?.next);
  const rest = await previewPage(c,{categories:['music'],after:batch.next});
  assert.equal(rest?.results[0]?.valid,39);
  assert.equal(rest?.next,null);
  console.log('OK preview pagination, imported exclusions and distinct withdrawal impact');
  for (let i=0; i<15; i++) await sync(cb);
  const pending = async () => (await overview(b,[cb])).links[0].pending;
  assert.equal(await pending(),100);
  const [firstPending] = await b.select().from(torrents).where(and(eq(torrents.isApproved,false), eq(torrents.isActive,true)))
    .orderBy(torrents.name).limit(1);
  await c.delete(torrents).where(eq(torrents.infoHash,firstPending.infoHash));
  await sync(cb);
  await sync(cb);
  assert.equal((await b.select().from(torrents).where(eq(torrents.id,firstPending.id)))[0].isActive,false);
  console.log('OK full moderation queue, second-partner rejection and withdrawals');
  const exportBefore = (await c.select().from(federationLinks).where(eq(federationLinks.id,bc.id)))[0]!;
  await c.update(federationLinks).set({canaryUntil:new Date(0)}).where(eq(federationLinks.id,bc.id));
  assert.equal(await serve(c,bc.id,{action:'list',after:'',check:[]}),null);
  assert.equal((await c.select().from(federationLinks).where(eq(federationLinks.id,bc.id)))[0]!.state,'quarantined');
  assert.equal(await checkPartner(c,bc,exportBefore,async()=>assert.fail('quarantined export')),false);
  await c.update(schema.settings).set({value:JSON.stringify({statement:'expired',publishedAt:'2020-01-01',validDays:1})})
    .where(eq(schema.settings.key,'warrant_canary'));
  assert.equal(await inspect(b,cb,c,bc),false);
  assert.equal((await current(cb)).state,'quarantined');
  await publish(c);
  assert.equal((await current(cb)).state,'quarantined');
  console.log('OK export-only timeout, expired canary, publication does not restore links');
  await b.insert(panicState).values({ isEncrypted:true });
  assert.equal(await previewPage(b,{categories:['music'],after:''}),null);
  await assert.rejects(serve(b,cb.id,{ action:'list', check:[], after:'' }),/locked/);
  await assert.rejects(changePairing(b, 'x'.repeat(32), [], {
    action:'invite',from:'b.example',to:'a.example',address:'203.0.113.8',
  }),/locked/);
  await b.update(panicState).set({isEncrypted:false});
  await changePolicy(b,[],{action:'leave'});
  assert.equal((await get(1)).isActive,false);
  assert.equal((await get(0)).isActive,true);
  assert.equal((await overview(b,[ab,cb])).links.filter(l=>l.state==='active').length,0);
  console.log('OK no transit, rejection persists, withdrawal, second source, revocation during transfer, panic, exit');

  const aSecret = randomBytes(32).toString('hex');
  const bSecret = randomBytes(32).toString('hex');
  const start = {action:'invite',from:'a.example',to:'b.example',address:'203.0.113.8'} as const;
  const respond = { ...start,from:'b.example',to:'a.example',address:'203.0.113.9' };
  const make = () => changePairing(a, aSecret, [], start);
  const own = async () => (await pendingInvites(a,aSecret))[0]!;
  assert.equal(await changePairing(a,aSecret,[ba],start),false);
  assert.equal(await changePairing(a,aSecret,[],{...start,to:start.from}),false);
  assert.deepEqual((await Promise.all([make(),make()])).sort(),[false,true]);
  const stale = await own();
  await a.update(schema.federationInvitations).set({expiresAt:new Date(0)});
  assert.equal((await pendingInvites(a,aSecret)).length,0);
  assert(await make());
  const first = await own();
  assert(first.code && !JSON.stringify(first).includes('privateKey'));
  assert(await changePairing(b,bSecret,[],respond));
  const [second] = await pendingInvites(b,bSecret);
  assert(second);
  const finish = {action:'pair',id:first.id,code:second.code,fingerprint:second.fingerprint} as const;
  const complete = () => changePairing(a,aSecret,[],finish);
  assert.equal(await changePairing(a,aSecret,[],{...finish,id:stale.id}),false);
  assert.equal(await changePairing(a,aSecret,[],{...finish,fingerprint:'0'.repeat(20)}),false);
  for (const patch of [{expires:1},{from:'c.example'},{to:'c.example'},{publicKey:'0'.repeat(59)}]) {
    const code = Buffer.from(JSON.stringify({...JSON.parse(Buffer.from(second.code,'base64url').toString()),...patch})).toString('base64url');
    const fingerprint = createHash('sha256').update(code).digest('hex').slice(0,20);
    assert.equal(await changePairing(a,aSecret,[],{...finish,code,fingerprint}),false);
  }
  assert.deepEqual((await Promise.all([complete(),complete()])).sort(),[false,true]);
  assert(await changePairing(b,bSecret,[],{action:'pair',id:second.id,code:first.code,fingerprint:first.fingerprint}));
  const left = (await loadPeers(a,aSecret,[])).peers[0]!;
  const right = (await loadPeers(b,bSecret,[])).peers[0]!;
  assert.equal(left.channel,right.channel);
  assert.equal(left.address,start.address);
  assert.equal(right.address,respond.address);
  assert(authentic(right,issue(left,{action:'list',after:'',check:[]})));
  assert.equal((await loadPeers(a,bSecret,[])).invalid,true);
  assert.equal(await incomingPeer(a,bSecret,left.channel),null);
  const stored = JSON.stringify(await a.select().from(schema.federationCredentials));
  assert(!stored.includes(left.key.toString('hex')) && !stored.includes(left.host));
  const [ready] = await a.select().from(federationLinks).where(eq(federationLinks.id,left.id));
  assert.equal(ready.state,'ready');
  assert.equal(await serve(a,left.id,{action:'list',after:'',check:[]}),null);
  // Give the old operator real rights. A new hostname on the same address
  // or a new pairing at the same hostname must not inherit them.
  assert.equal(await changePolicy(b,[right],{action:'activate',generation:(await current(right)).generation,
    id:right.id,exports:['music'],destination:'music'}),false);
  const priorLink = await current(right);
  assert.equal(priorLink.state,'active');
  assert.deepEqual(priorLink.exports,['music']);
  assert.equal(priorLink.destination,'music');
  const [moved] = parsePartners('moved.example@'+right.address+'@'+right.key.toString('hex'));
  assert(moved);
  assert.notEqual(moved.id,right.id);
  assert.equal(await current(moved),undefined);
  assert.equal(await serve(b,moved.id,{action:'list',after:'',check:[]}),null);
  assert.equal(await changePolicy(b,[moved],{action:'activate',generation:priorLink.generation,
    id:moved.id,exports:['music'],destination:'music'}),null);
  assert.equal(await changePolicy(a,[],{action:'revoke',generation:ready.generation,id:left.id,exports:[],destination:null}),false);
  assert.equal(await incomingPeer(a,aSecret,left.channel),null);
  assert(await make());
  const again = await own();
  assert.equal(await changePairing(a,aSecret,[],{...finish,id:again.id}),false);
  assert(await changePairing(a,aSecret,[],{action:'cancel',id:again.id}));
  assert.equal((await pendingInvites(a,aSecret)).length,0);
  assert(await changePairing(b,bSecret,[],{...respond,to:'third.example'}));
  const paired = await current(right);
  await changePolicy(b,[],{action:'revoke',id:right.id,generation:paired.generation,exports:[],destination:null});
  assert.equal((await pendingInvites(b,bSecret)).length,0);
  assert(await changePairing(b,bSecret,[],respond));
  assert(await make());
  const finalA = await own();
  const [finalB] = await pendingInvites(b,bSecret);
  assert(finalB);
  assert(await changePairing(b,bSecret,[],{action:'pair',id:finalB.id,code:finalA.code,fingerprint:finalA.fingerprint}));
  const replacement = (await loadPeers(b,bSecret,[])).peers[0]!;
  assert.equal(replacement.host,right.host);
  assert.equal(replacement.address,right.address);
  assert.notEqual(replacement.channel,right.channel);
  assert.notEqual(replacement.id,right.id);
  assert.equal((await current(right)).state,'revoked');
  assert.equal(await incomingPeer(b,bSecret,right.channel),null);
  assert(!authentic(replacement,issue(left,{action:'canary'})));
  const fresh = await current(replacement);
  assert.equal(fresh.state,'ready');
  assert.deepEqual(fresh.exports,[]);
  assert.equal(fresh.destination,null);
  assert.equal(await serve(b,replacement.id,{action:'list',after:'',check:[]}),null);
  assert.equal(await changePolicy(b,[replacement],{action:'activate',generation:priorLink.generation,
    id:replacement.id,exports:['music'],destination:'music'}),null);
  console.log('OK moved domain and replacement operator on original domain inherit no permissions');
  assert(await changePairing(b,bSecret,[],{...respond,to:'third.example'}));
  await changePolicy(b,[],{action:'leave'});
  assert.equal((await pendingInvites(b,bSecret)).length,0);
  assert.equal((await loadPeers(b,bSecret,[])).peers.length,0);
  assert.equal(await incomingPeer(b,bSecret,right.channel),null);
  console.log('OK concurrent pairing, expiry, domain binding, encrypted credentials, replay after revoke, global exit');

  // Raw sizes determine the scan budget, even when the cleaned copies are tiny.
  await c.insert(categories).values({id:'limits',slug:'limits',name:'Limits'});
  let rawBytes = 0;
  let cleanBytes = 0;
  for (const id of ['large-a','large-b','missing','oversize','public','sensitive']) {
    const info = { name:id, length:20, private:id === 'public' ? 0 : 1,
      'piece length':32, pieces:Buffer.alloc(20), ...(id === 'sensitive' ? {source:'secret?passkey=PRIVATE'} : {}) };
    const infoHash = createHash('sha1').update(bencode.encode(info)).digest('hex');
    const padding = id.startsWith('large') ? 3 * 1024 * 1024 : id === 'oversize' ? MAX_TORRENT_BYTES : 0;
    const torrentData = id === 'missing' ? null : Buffer.from(bencode.encode({comment:Buffer.alloc(padding),info}));
    await c.insert(torrents).values({id,uploaderId:'owner',categoryId:'limits',name:id,size:20,isApproved:true,torrentData,infoHash});
    if (torrentData && id !== 'oversize') rawBytes += torrentData.length;
    if (id.startsWith('large')) cleanBytes += bencode.encode({info}).length;
  }
  assert.deepEqual((await inventory(c)).get('limits'),{candidates:4,excluded:0,incomplete:2,bytes:rawBytes});
  const large = await previewPage(c,{categories:['limits'],after:''});
  assert.equal(large?.next,'large-a');
  assert.equal(large.results[0]?.valid,1);
  const last = await previewPage(c,{categories:['limits'],after:large.next});
  assert.equal(last?.next,null);
  assert.deepEqual(last.results,[{category:'limits',valid:1,sensitive:1,incompatible:1,bytes:cleanBytes-large.results[0]!.bytes}]);
  assert(!JSON.stringify(last).includes('PRIVATE'));
  console.log('OK preview byte limit, missing and oversized metadata, clean sizes, public and sensitive rejections');
} finally {
  await Promise.all(clients.map(client => client.end()));
}
