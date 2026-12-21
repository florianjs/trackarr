import assert from 'node:assert/strict';
import { spawn, type ChildProcess } from 'node:child_process';
import { randomBytes, randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { readFile } from 'node:fs/promises';
import bencode from 'bencode';
import { prepareSeed } from '../../shared/utils/release/crossSeed';
import { createServer } from 'node:net';
import { drizzle } from 'drizzle-orm/postgres-js';
import { eq } from 'drizzle-orm';
import postgres from 'postgres';
import type { Page } from '../../e2e/node_modules/@playwright/test/index.mjs';
import * as schema from '../../server/db/schema';
import { capacityReport, defaults, reserve, settle } from '../../server/federation/capacity';
import { Overloaded } from '../../server/federation/lease';

async function port() {
  const socket = createServer().listen(0,'127.0.0.1');
  await once(socket,'listening');
  const address = socket.address();
  assert(address && typeof address !== 'string');
  socket.close();
  await once(socket,'close');
  return address.port;
}

// Compare bytes without printing personalized fields in assertion errors.
function checkTiers(bytes: Buffer, key: string, hash: string) {
  const { info } = bencode.decode(bytes);
  const primary = 'https://receiver.example/announce?passkey=' + key;
  const replica = 'https://standby.example/announce?passkey=' + key;
  assert(prepareSeed(bytes, 'rescue', '').original === hash);
  assert(bytes.equals(bencode.encode({ info, announce:primary, 'announce-list':[[primary],[replica]] })),
    'Only the approved primary and standby may receive this member’s passkey');
}

export async function accessTest(page:Page, base:string, hash:string, database:string) {
  assert.match(database,/^postgres:\/\/postgres:[a-f0-9]{48}@127\.0\.0\.1:\d+\/lab_receiver$/);
  const connection = postgres(database);
  const site = drizzle(connection,{schema});
  const trackers: {child:ChildProcess; url:string; redis:boolean}[] = [];
  const passkey = randomBytes(16).toString('hex');
  const shot = 'shot-'+randomUUID()+'.webp';
  const browser = page.context().browser();
  assert(browser);
  const member = await browser.newPage({baseURL:base,ignoreHTTPSErrors:true,locale:'en-US',viewport:{width:390,height:844}});
  const close = async () => {
    await member.close();
    await Promise.all(trackers.map(async ({child})=>{
      if (child.exitCode !== null || child.signalCode !== null) return;
      const done = once(child,'exit');
      child.kill();
      await done;
    }));
    await connection.end();
  };
  try {
    const [admin] = await site.select({id:schema.users.id,passkey:schema.users.passkey}).from(schema.users);
    const [listing] = await site.select({id:schema.torrents.id}).from(schema.torrents);
    const [match] = await site.select().from(schema.seedFingerprints);
    assert(admin && listing && match);
    await member.route('**/*', route => route.request().url().startsWith(base + '/') ? route.continue() : route.abort());
    await site.insert(schema.users).values({id:'lab-reader',username:'reader',passkey});
    await site.insert(schema.torrentScreenshots).values({torrentId:listing.id,name:shot,data:Buffer.from('lab image')});
    if (process.env.LAB_TRACKER === '1') {
      for (const redis of [true,false]) {
        const http = await port();
        const internal = await port();
        const child = spawn('tracker/target/debug/trackarr-tracker',[],{
          stdio:'inherit',
          env:{
            PATH:process.env.PATH, NODE_ENV:'production', DATABASE_URL:database, DB_SSL:'false',
            TRACKER_HTTP_PORT:String(http),TRACKER_INTERNAL_PORT:String(internal),TRACKER_LOOPBACK_ONLY:'true',
            REDIS_URL:redis ? process.env.REDIS_URL : 'redis://127.0.0.1:'+await port(),
            REDIS_PASSWORD:process.env.REDIS_PASSWORD,REDIS_KEY_PREFIX:'receiver:',REDIS_COMMAND_TIMEOUT_MS:'500',
            IP_HASH_SECRET:randomBytes(32).toString('hex'),RUST_LOG:'error',
          },
        });
        trackers.push({child,url:'http://127.0.0.1:'+http,redis});
        for (let attempt=0; ; attempt++) {
          const health = await fetch('http://127.0.0.1:'+internal+'/health').catch(()=>null);
          if (health?.ok) break;
          assert(attempt<100 && child.exitCode===null,'Rust tracker failed to start');
          await new Promise(resolve=>setTimeout(resolve,100));
        }
      }
    }

    async function verify(phase:'pending'|'approved'|'withdrawn') {
      const allowed = phase==='approved';
      const encoded = hash.replace(/../g,byte=>'%'+byte);
      const query = 'info_hash='+encoded+'&passkey='+passkey;
      const pressure=allowed && trackers.length>0;
      if (pressure) {
        const current=await capacityReport(site);
        assert(current);
        await capacityReport(site,{policy:{...defaults,parallel:1},revision:current.revision});
      }
      const held=pressure?await reserve(site,{side:'output',id:'saturated',max:1024*1024}):null;
      if (held) await assert.rejects(reserve(site,{side:'output',id:'waiting',max:1024}),Overloaded);
      await Promise.all(trackers.map(async ({url,redis})=>{
        const start = performance.now();
        const response = await fetch(url+'/announce?'+query+'&peer_id=-TR4000-123456789012&port=6881&left=3&compact=1');
        const result = Buffer.from(await response.arrayBuffer()).toString('latin1');
        assert.equal(result.includes('Torrent not found or inactive'),!allowed,'announce '+phase);
        assert.equal(result.includes('interval'),allowed,'announce interval '+phase);
        if (phase==='withdrawn') {
          console.log('OK first Rust announce refused '+(redis?'with':'without')+' Redis, request took '+Math.ceil(performance.now()-start)+' ms');
        }
        const scrape = await fetch(url+'/scrape?'+query);
        const body = Buffer.from(await scrape.arrayBuffer());
        assert(body.includes('files'));
        assert.equal(body.includes(Buffer.from(hash,'hex')),allowed,'scrape '+phase);
      }));

      if (held) {
        await settle(site,held,held.bytes,held.bytes);
        console.log('OK Rust announces and scrapes with every federation slot occupied, with and without Redis');
      }
      // Sign in after demotion so the client session also reflects the member role.
      const role = (isAdmin:boolean) => site.update(schema.users).set({isAdmin}).where(eq(schema.users.id,admin.id));
      await role(false);
      try {
        if (phase === 'pending') {
          await member.goto('/auth/login');
          await member.waitForLoadState('networkidle');
          await member.locator('#username').fill('marin_lab');
          await member.locator('#password').fill('PrivateLab123!');
          await member.getByRole('button',{name:'Sign In'}).click();
          await member.waitForURL(base+'/');
          await member.context().addCookies([{name:'trackarr_locale',value:'fr',url:base}]);
        }
        if (allowed) {
          await member.goto('/torrents/'+hash);
          const hint = member.locator('[data-hint="importedDownload"]');
          await hint.waitFor();
          const seed=member.locator('[data-local-seed]');
          await seed.locator('summary').click();
          assert((await seed.innerText()).includes('100 %'));
          await seed.screenshot({path:'e2e-results/federation/catalog/first-seed-fr.png'});
          assert((await hint.innerText()).includes('Télécharger'));
          assert.equal(await member.getByRole('button',{name:'Modifier'}).count(),0);
          await member.locator('.release-heading').screenshot({path:'e2e-results/federation/catalog/hint-member-fr.png'});
          assert(await member.evaluate(()=>document.documentElement.scrollWidth <= window.innerWidth));
          await hint.getByRole('button',{name:'Masquer cette astuce'}).click();
          await member.reload();
          await member.waitForLoadState('networkidle');
          assert.equal(await hint.count(),0);
          // Simulate a fresh browser preference, then use the real download control.
          await member.evaluate(() => {
            for (const key of Object.keys(localStorage)) {
              if (key.startsWith('trackarr:hint:') && key.endsWith(':importedDownload:v1')) localStorage.removeItem(key);
            }
          });
          await member.reload();
          await hint.waitFor();
          const [download] = await Promise.all([
            member.waitForEvent('download'),
            member.getByRole('link',{name:'Télécharger',exact:true}).click(),
          ]);
          assert.equal(await download.failure(),null);
          await hint.waitFor({state:'detached'});
          await member.reload();
          await member.waitForLoadState('networkidle');
          assert.equal(await hint.count(),0);
          console.log('OK mobile member tip dismissed by close or download, persisted on reload');
          // Start a fresh traffic window after the repeated catalogue page loads.
          await new Promise(resolve => setTimeout(resolve, 10_100));
          await member.goto('/upload/cross-seed');
          const migration = member.locator('[data-hint="migrate"]');
          await migration.getByRole('button',{name:'Mon ancien tracker a disparu'}).click();
          await migration.waitFor({state:'detached'});
          const lookup = member.waitForRequest(req => req.url().endsWith('/api/torrents/matches'));
          const original = await readFile(await download.path());
          checkTiers(original, admin.passkey, hash);
          const alternate = Buffer.from(bencode.encode({
            info:{...bencode.decode(original).info,source:'previous'},
            announce:'https://old.invalid/announce?passkey=PRIVATE',
          }));
          const other = prepareSeed(alternate,'migrate','').original;
          assert.notEqual(other,hash);
          await member.locator('input[accept=".torrent"]').setInputFiles([
            {name:'other-private.torrent',mimeType:'application/x-bittorrent',buffer:alternate},
            {name:'member-private.torrent',mimeType:'application/x-bittorrent',buffer:original},
          ]);
          const query = (await lookup).postDataJSON();
          assert.deepEqual(query,{hashes:[other,hash],fingerprints:[match.fingerprint,match.fingerprint]});
          await member.getByText('Remplacer l’annonce',{exact:true}).waitFor();
          assert.equal(await member.locator('.publish,.line button').count(),0);
          assert(await member.evaluate(()=>document.documentElement.scrollWidth <= window.innerWidth));
          const [journal] = await Promise.all([
            member.waitForEvent('download'),
            member.getByRole('button',{name:'Journal local'}).click(),
          ]);
          const stream = await journal.createReadStream();
          let report = '';
          for await (const chunk of stream) report += chunk;
          assert.deepEqual(JSON.parse(report),[{original:other,action:'duplicate'},{original:hash,target:hash,action:'replaceTask'}]);
          await member.evaluate(() => window.scrollTo(0,0));
          await member.screenshot({path:'e2e-results/federation/catalog/migrate-fr.png',fullPage:true});
          console.log('OK French member migration, hashes only, no duplicate download or publication, local report');
        }
        const req = member.request;
        for (const suffix of ['', '?search='+hash, '?search=federation-lab']) {
          const list = await req.get(base+'/api/torrents'+suffix);
          assert.equal(list.status(),200);
          const {data} = await list.json();
          assert.equal(data.some((row:{infoHash:string})=>row.infoHash===hash),allowed,'list '+phase);
        }
        const item = base+'/api/torrents/'+hash;
        for (const path of [item,item+'/download',base+'/uploads/'+shot]) {
          assert.equal((await req.get(path)).status(),allowed?200:404,phase+' '+path);
        }
        const imported = await req.get(item+'/download',{headers:{'x-trackarr-import':'1'}});
        assert.equal(imported.status(),allowed?200:404);
        if (allowed) checkTiers(await imported.body(), admin.passkey, hash);
        const matches = await req.post(base+'/api/torrents/matches',{data:{hashes:[hash],fingerprints:[match.fingerprint]}});
        assert.equal(matches.status(),200);
        assert.equal((await matches.json()).length,allowed?2:0);
        const api = base+'/api/torznab/';
        const download = await req.get(api+'download?id='+hash+'&apikey='+passkey);
        assert.equal(download.status(),allowed?200:403,'Torznab download '+phase);
        if (allowed) {
          assert(admin.passkey !== passkey);
          checkTiers(await download.body(), passkey, hash);
          console.log('OK B05 web, import and Torznab, two accounts, exact HA tiers and original hash');
        }
        for (const path of [base+'/api/rss/latest',base+'/api/rss/category/review',api+'api?t=search&apikey='+passkey]) {
          const feed = await req.get(path);
          assert.equal(feed.status(),200,'feed '+phase);
          assert.equal((await feed.text()).includes(hash),allowed,'feed visibility '+phase);
        }
      } finally { await role(true); }
      console.log('OK member access '+phase+' on catalogue, hash and title search, detail, downloads, image, matches, RSS and Torznab');
    }
    return {verify,close};
  } catch (error) {
    await close();
    throw error;
  }
}
