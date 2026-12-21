// Two separate Node processes. Only the ephemeral databases created by lab.sh.
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { eq } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/postgres-js';
import postgres from 'postgres';
import bencode from 'bencode';
import * as schema from '../../server/db/schema';
import { normalizeTorrent } from '../../server/utils/torrentFile';
import { serve, type Exchange } from '../../server/federation/catalog';
import { changePolicy } from '../../server/federation/management';
import { parsePartners } from '../../server/federation/protocol';
import { checkPartner, pull } from './manual';

const url = process.env.DATABASE_URL || '';
assert.match(url,/^postgres:\/\/postgres:[a-f0-9]{48}@127\.0\.0\.1:\d+\/lab_a$/);
const start = process.argv[2] === 'start';
assert(start || process.argv[2] === 'resume');
const origin = postgres(url.replace(/lab_a$/,'lab_origin'));
const mirror = postgres(url.replace(/lab_a$/,'lab_mirror'));
const a = drizzle(origin,{schema});
const b = drizzle(mirror,{schema});
const { federationLinks:links, torrents } = schema;
const [sender,receiver] = parsePartners('a.example@8.8.8.8@'+'ab'.repeat(32)+',b.example@8.8.8.8@'+'cb'.repeat(32));
const current = async (site:typeof a) => (await site.select().from(links))[0]!;
const rows = Array.from({length:10001},(_,i) => {
  const name = 'inventory-'+i;
  const file = normalizeTorrent(bencode.encode({ info: {
    name, length:20, private:1, 'piece length':32, pieces:Buffer.alloc(20,i%256),
  }}));
  return {id:name, name, size:20, uploaderId:'owner', categoryId:'share',
    isApproved:true, infoHash:file.infoHash, torrentData:file.data};
}).sort((x,y)=>x.infoHash < y.infoHash ? -1 : 1);

async function seed() {
  for (const site of [a,b]) {
    await site.insert(schema.categories).values({id:'share',name:'Share',slug:'share'});
    await site.insert(schema.settings).values({key:'warrant_canary',value:JSON.stringify({
      epoch:randomUUID(),statement:'Lab',publishedAt:new Date().toISOString(),validDays:1,
    })});
  }
  await a.insert(schema.users).values({id:'owner',username:'owner',passkey:randomUUID()});
  for (let i=1;i<rows.length;i+=200) await a.insert(torrents).values(rows.slice(i,i+200));
  for (const [site,peer] of [[a,receiver],[b,sender]] as const) {
    await changePolicy(site,[peer],{action:'activate',id:peer.id,generation:null,
      exports:site===a ? ['share'] : [], destination:site===b ? 'share' : null});
  }
}
async function refresh() {
  assert(await checkPartner(a,receiver,await current(a),(_,q)=>serve(b,sender.id,q)));
  assert(await checkPartner(b,sender,await current(b),(_,q)=>serve(a,receiver.id,q)));
}

let samples=0, pages=0, audits=0, calls=0;
const seen = new Set<string>();
const send:Exchange = async (_,q) => {
  if (++calls % 50 === 1) {
    const active = await origin`select pid from pg_stat_activity where datname in ('lab_origin','lab_mirror')
      and pid<>pg_backend_pid() and xact_start is not null and backend_type='client backend'`;
    assert.equal(active.length,0,'SQL transaction held at remote exchange');
    samples++;
  }
  if (q.action==='list') {
    if (q.inventory==='audit') audits++;
    else pages++;
  } else if (q.action==='get') {
    for (const hash of q.hashes) {
      assert(!seen.has(hash),'repeated GET for an imported hash');
      seen.add(hash);
    }
  }
  return serve(a,receiver.id,q);
};
const approve = async () => {
  // Synthetic moderation in the disposable receiver only.
  await mirror`update torrents set is_approved=true where is_active and not is_approved`;
};

try {
  if (start) await seed();
  else {
    const bookmark=await current(b);
    assert.equal(bookmark.cursor,rows[5100].infoHash);
    assert(bookmark.inventoryPage);
    const prior=await mirror`select info_hash from torrents`;
    assert.equal(prior.length,5100);
    for (const row of prior) seen.add(row.info_hash);
    // Insert behind the cursor, edit, withdraw and move out of coverage.
    await a.insert(torrents).values(rows[0]);
    await a.update(torrents).set({name:'remote edit'}).where(eq(torrents.id,rows[2].id));
    await a.delete(torrents).where(eq(torrents.id,rows[3].id));
    await a.update(torrents).set({categoryId:null}).where(eq(torrents.id,rows[4].id));
    console.log('OK new process resumed at 5100 with pending descriptors and concurrent catalogue changes');
  }
  let passes=0, lastReviewed=seen.size;
  for (let i=0;i<1800;i++) {
    if (i%80===0) await refresh();
    const before = await current(b);
    assert(await pull(b,sender,before,send));
    if (seen.size-lastReviewed===100) {
      await approve();
      lastReviewed=seen.size;
      if (seen.size%1000===0) console.log('OK reviewed',seen.size);
    }
    if (start && seen.size===5100) break;
    if (!start && !(await current(b)).cursor && ++passes===2) break;
  }
  assert(audits>0 && pages>0 && samples>0);
  if (start) assert.equal(seen.size,5100);
  else {
    assert.equal(passes,2);
    assert.equal(seen.size,10001);
    await approve();
    const expected=await origin`select info_hash from torrents where category_id='share' and is_active and is_approved order by info_hash`;
    const received=await mirror`select info_hash from torrents where is_active and is_approved order by info_hash`;
    assert.equal(expected.length,9999);
    assert.deepEqual(received.map(r=>r.info_hash),expected.map(r=>r.info_hash));
    const [edited]=await mirror`select name from torrents where info_hash=${rows[2].infoHash}`;
    assert.equal(edited.name,rows[2].name);
    console.log('OK 9999 eligible listings exactly, no repeated GET or overwritten local title');
  }
  console.log({pages,audits,samples,calls});
} finally { await Promise.all([origin.end(),mirror.end()]); }
