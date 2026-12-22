// Optional smoke test using only disposable services from lab.sh and a local build.
import { execFileSync, spawn } from 'node:child_process';
import { randomBytes, randomUUID } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createServer } from 'node:net';
import { once } from 'node:events';
import assert from 'node:assert/strict';
import { chromium, expect } from './playwright';
import bencode from 'bencode';
import postgres from 'postgres';
import { drizzle } from 'drizzle-orm/postgres-js';
import * as schema from '../../server/db/schema';
import { issue, type Partner } from '../../server/federation/protocol';
import { changePairing, loadPeers, pendingInvites } from '../../server/federation/pairing';
import { changePolicy } from '../../server/federation/management';
import { accessTest } from './access';
import { checkPartner, pull } from './manual';
import { serve } from '../../server/federation/catalog';
import { exchange } from '../../server/federation/transport';
import { normalizeTorrent } from '../../server/utils/torrentFile';
import { pilotNotice } from '../../shared/utils/peerConsent';

const secret = () => randomBytes(32).toString('hex');
const database = process.env.DATABASE_URL || '';
assert.match(database, /^postgres:\/\/postgres:[a-f0-9]{48}@127\.0\.0\.1:\d+\/lab_a$/);
const buffer = Buffer.from(bencode.encode({
  announce:'https://old.example/announce?passkey=PRIVATE',comment:'PRIVATE',
  'announce-list':[['https://partner.example/announce?passkey=PRIVATE']],
  info:{ name:'federation-lab.bin',private:1,length:3,'piece length':16384,pieces:Buffer.alloc(20,1) },
}));
const receiverSecret = secret();

async function exercise(receiving: boolean) {
  const socket = createServer().listen(0, '127.0.0.1');
  await once(socket, 'listening');
  const address = socket.address();
  assert(address && typeof address !== 'string');
  const baseURL = 'https://127.0.0.1:' + address.port;
  socket.close();
  await once(socket, 'close');
  const appSecret = receiving ? receiverSecret : secret();
  const ipSecret = secret();
  const panic = process.env.LAB_PANIC === '1' ? await import('./panic') : null;
  const scratch = panic ? mkdtempSync(join(tmpdir(), 'trackarr-panic-')) : null;
  const logs: Buffer[] = [];
  const launch = (demo = false, port = address.port) => spawn(process.execPath, ['.output/server/index.mjs'], {
    stdio: panic ? 'pipe' : 'inherit',
    env: {
      ...(scratch ? { TMPDIR:scratch, TMP:scratch, TEMP:scratch } : {}),
      PATH: process.env.PATH, NODE_ENV:'production', HOST:'127.0.0.1', PORT:String(port),
      NITRO_SSL_CERT:readFileSync(process.env.NODE_EXTRA_CA_CERTS!, 'utf8'),
      NITRO_SSL_KEY:readFileSync(process.env.LAB_KEY!, 'utf8'),
      DATABASE_URL:database.replace('lab_a',receiving ? 'lab_receiver' : 'lab_web'), DB_SSL:'false',
      REDIS_KEY_PREFIX:receiving ? 'receiver:' : 'sender:',
      TRACKARR_PRESERVATION_REPORT:process.env.LAB_RARITY_UI === '1' ? 'e2e-results/federation/preservation/test-report.json' : '',
      NUXT_PUBLIC_TRACKER_HTTP_URL:receiving ? 'https://receiver.example/announce' : 'https://sender.example/announce',
      TRACKER_BACKUP_HTTP_URLS:receiving
        ? 'https://standby.example/announce,https://STANDBY.example:443/announce,http://plain.example/announce'
        : '',
      REDIS_URL:process.env.REDIS_URL, REDIS_PASSWORD:process.env.REDIS_PASSWORD, REDIS_COMMAND_TIMEOUT_MS:'300',
      NUXT_APP_SECRET:appSecret, IP_HASH_SECRET:ipSecret, NUXT_SESSION_COOKIE_SECURE:'false',
      UPDATE_CHECK:'false', TRACKARR_DEMO:String(demo), FEDERATION_PEERS:'', FEDERATION_DISABLED:String(receiving),
    },
  });
  let app = launch();
  app.stdout?.on('data', chunk => logs.push(chunk));
  app.stderr?.on('data', chunk => logs.push(chunk));
  const stop = async (target = app) => {
    if (target.exitCode === null && target.signalCode === null) {
      const exited = once(target, 'close');
      target.kill();
      await exited;
    }
  };
  const out = process.env.LAB_ADMIN_PILOT==='1'
    ? 'e2e-results/federation/admin-pilot/catalog' : 'e2e-results/federation/catalog';
  mkdirSync(out,{recursive:true});
  try {
    const browser = await chromium.launch();
    try {
      const page = await browser.newPage({ baseURL, ignoreHTTPSErrors:true, locale:'en-US', viewport:{width:1280,height:840} });
      page.setDefaultTimeout(15000);
      await page.route('**/*', route => route.request().url().startsWith(baseURL + '/') ? route.continue() : route.abort());
      page.on('pageerror', e => console.error(e.message));
      let confirmation = '';
      page.on('dialog', d => { confirmation = d.message(); return d.accept(); });
      const healthy = () => expect.poll(async () => fetch(baseURL + '/api/health').then(r=>r.status).catch(()=>0), {timeout:20000}).toBe(200);
      await healthy();
      const api = baseURL + '/api/admin/federation';
      assert.equal((await fetch(api)).status,401);
      assert.equal((await fetch(api+'/pairing',{method:'POST',headers:{'Content-Type':'application/json'},body:'{}'})).status,401);
      await page.goto('/');
      await page.waitForLoadState('networkidle');
      const brand = page.locator('img[src="/images/trackarr-hydra.webp"]');
      await brand.first().evaluate((img:HTMLImageElement) => img.decode());
      await expect(page.locator('link[rel="icon"]')).toHaveAttribute('href','/favicon.png');
      for (const [name,value] of Object.entries({
        Username:'marin_lab',Password:'PrivateLab123!', 'Confirm Password':'PrivateLab123!',
        'Panic Password':'RecoveryLab123!', 'Confirm Panic Password':'RecoveryLab123!',
      })) await page.getByRole('textbox',{name,exact:true}).fill(value);
      await page.getByRole('button',{name:'Create Admin Account'}).click();
      await expect(page.getByRole('link',{name:'Administration'})).toBeVisible({timeout:40000});
      if (panic) return await panic.exercisePanic(page,baseURL,database,appSecret);
      if (process.env.LAB_RARITY_UI === '1') {
        const { rarityUI } = await import('./rarity-browser');
        return await rarityUI(page,baseURL,database.replace('lab_a','lab_web'));
      }
      if (receiving) {
        const hash = normalizeTorrent(buffer).infoHash;
        const queue = await page.request.get(baseURL + '/api/mod/torrents/pending?page=1');
        assert.equal(queue.status(),200);
        const { data } = await queue.json();
        assert.equal(data.length,1);
        assert.equal(data[0].federated,true);
        assert.equal(data[0].infoHash,hash);
        const checks = await accessTest(page,baseURL,hash,database.replace('lab_a','lab_receiver'));
        try {
          await checks.verify('pending');
          const approval = await page.request.post(baseURL + '/api/mod/torrents/' + hash + '/approve',{data:{}});
          assert.equal(approval.status(),200);
          await checks.verify('approved');
          const download = await page.request.get(baseURL + '/api/torrents/' + hash + '/download');
          assert.equal(download.status(),200);
          const body = await download.body();
          assert.equal(normalizeTorrent(body).infoHash,hash);
          assert.match(body.toString('latin1'),/https:\/\/receiver\.example\/announce\?passkey=[a-f0-9]{32}/);
          assert.ok(!body.includes('PRIVATE'));
          console.log('OK origin offline, destination moderation, local announce and identical hash');
          await page.goto('/admin/federation');
          await expect(page.locator('.summary')).toContainText('Federation disabled by the server');
          await expect(page.getByRole('button',{name:'Enable sharing'})).toHaveCount(0);
          const { links } = await (await page.request.get(api)).json();
          assert.equal(links[0].host,'partner.example');
          const { id,generation,destination } = links[0];
          assert.equal((await page.request.post(api,{data:{action:'activate',id,generation,destination,exports:[]}})).status(),403);
          assert.equal((await page.request.post(api+'/pairing',{data:{
            action:'invite',from:'receiver.example',to:'third.example',address:'203.0.113.7',
          }})).status(),403);
          await page.getByRole('button',{name:'Return to independent mode'}).click();
          await expect(page.locator('form.card')).toHaveCount(0);
          assert.match(confirmation,/Local listings that will lose their last source and be hidden · 1/);
          await checks.verify('withdrawn');
        } finally { await checks.close(); }
        console.log('OK persisted pairing, server override blocks activation and new invitations, exit remains available');
        return;
      }
      await page.context().addCookies([{name:'trackarr_locale',value:'fr',url:baseURL}]);
      await page.goto('/admin');
      await page.locator('#app-sidebar .brand img[src="/images/trackarr-hydra.webp"]').screenshot({path:out+'/hydra.png'});
      const hint = page.locator('[data-hint="federation"]');
      await expect(hint).toContainText('Ouvrez Fédération');
      await hint.screenshot({path:out+'/hint-admin-fr.png'});
      await hint.getByRole('link',{name:'Fédération'}).click();
      await expect(page).toHaveURL(baseURL+'/admin/federation');
      await page.context().addCookies([{name:'trackarr_locale',value:'en',url:baseURL}]);
      await page.goto('/admin');
      await page.waitForLoadState('networkidle');
      await expect(hint).toHaveCount(0);
      console.log('OK dashboard tip opens federation and stays dismissed after a locale switch');
      const checkArt = async (scene: string) => {
        const image = page.locator('.summary img');
        await expect(image).toHaveAttribute('src','/images/federation/'+scene+'.webp');
        await image.evaluate((img: HTMLImageElement) => img.decode());
        assert(await page.evaluate(()=>document.documentElement.scrollWidth <= window.innerWidth));
      };
      await page.goto('/admin/federation');
      await page.waitForLoadState('networkidle');
      await checkArt('independent');
      const limits=page.locator('details.capacity');
      const initial=(await (await page.request.get(api)).json()).capacity;
      await limits.locator('summary').click();
      await limits.locator('[name=peer]').fill('320');
      await limits.getByRole('button',{name:'Save',exact:true}).click();
      await expect(limits.locator('button[type=submit]')).toBeDisabled();
      await page.reload();
      await page.waitForLoadState('networkidle');
      await expect(limits.locator('[name=peer]')).toHaveValue('320');
      assert.equal((await page.request.post(api+'/capacity',{data:{policy:initial.policy,revision:initial.revision}})).status(),409);
      console.log('OK site limits saved, stale policy refused');
      await page.getByRole('link',{name:'Catalogue succession'}).click();
      await expect(page.getByRole('heading',{name:'Catalogue succession'})).toBeVisible();
      await expect(page.locator('button[type="submit"]').last()).toBeDisabled();
      await page.goto('/admin/federation');
      await expect(page.getByText(/Publish a valid warrant canary/)).toBeVisible();
      const publish = () => page.request.put(baseURL+'/api/admin/canary',{data:{statement:'Lab only',validDays:1}});
      assert.equal((await publish()).status(),200);
      await page.reload();
      await page.waitForLoadState('networkidle');
      await page.getByRole('link',{name:'Catalogue succession'}).click();
      const handover=page.locator('.succession');
      await handover.locator('button[type="submit"]').click();
      await expect(handover.locator('textarea[readonly]')).toHaveValue(/^[\w-]{59}\.[\w-]{59}$/);
      await expect(handover).toContainText('No monitored mandates yet');
      await handover.locator('select').first().selectOption('issue');
      await page.setViewportSize({width:390,height:844});
      await page.evaluate(()=>window.scrollTo(0,0));
      await page.screenshot({path:out+'/succession.png',fullPage:true});
      await handover.locator('select').first().selectOption('align');
      await expect(handover.getByText('Only one of the two sites can follow the other.')).toBeVisible();
      await expect(handover.getByLabel('Signed approval')).toBeVisible();
      await expect(handover.getByLabel('Successor public key')).toHaveCount(0);
      await page.screenshot({path:out+'/succession-align.png',fullPage:true});
      await handover.locator('select').first().selectOption('identity');
      await page.context().addCookies([{name:'trackarr_locale',value:'fr',url:baseURL}]);
      await page.reload();
      await page.waitForLoadState('networkidle');
      await handover.locator('select').first().selectOption('simulate');
      await expect(handover).toContainText('Vérifier un lot sans importer');
      await page.screenshot({path:out+'/succession-fr.png',fullPage:true});
      // Display-only fixture. The real five-database test exercises the receipts.
      const hashSample='21ab'.repeat(10);
      await page.route('**/api/admin/federation/protection',route=>route.fulfill({json:{reports:[{
        id:'f0c4705a-52d9-4ad3-bcf3-262465c1d980',scope:'mandate',released:false,acknowledgements:0,
        results:[{hash:hashSample,state:'lost',copies:1,revision:'83b12342a108',previous:'83b12342a108',confirmed:Date.now()-3600000}],
        checks:[{operator:'atlas',zone:'paris',hashes:[hashSample],checked:Date.now()},
          {operator:'aurora',zone:'oslo',hashes:[],checked:Date.now()}],
      }]}}));
      await handover.locator('.panel button').first().click();
      await expect(handover).toContainText('1/2 · Protection perdue');
      await handover.locator('select').first().selectOption('seal');
      await expect(handover).toContainText('Zone de panne');
      const art=handover.getByRole('checkbox',{name:'Inclure les images locales'});
      await expect(art).not.toBeChecked();
      await art.check();
      await expect(art).toBeChecked();
      await expect(handover).toContainText('384 Kio');
      await handover.locator('select').first().selectOption('deposit');
      await expect(art).toHaveCount(0);
      await handover.locator('select').first().selectOption('seal');
      await expect(art).not.toBeChecked();
      await expect(handover.locator('button[type="submit"]')).toBeEnabled();
      assert(await page.evaluate(()=>document.documentElement.scrollWidth <= window.innerWidth));
      await page.screenshot({path:out+'/protection-fr.png',fullPage:true});
      await page.unroute('**/api/admin/federation/protection');
      await page.context().addCookies([{name:'trackarr_locale',value:'ar',url:baseURL}]);
      await page.reload();
      await page.waitForLoadState('networkidle');
      await handover.locator('select').first().selectOption('seal');
      await expect(handover.getByRole('checkbox',{name:'تضمين الصور المحلية'})).not.toBeChecked();
      assert(await page.evaluate(()=>document.documentElement.scrollWidth <= window.innerWidth));
      await handover.locator('select').first().selectOption('deliver');
      await expect(page.locator('html')).toHaveAttribute('dir','rtl');
      await page.screenshot({path:out+'/succession-ar.png',fullPage:true});
      await page.context().addCookies([{name:'trackarr_locale',value:'en',url:baseURL}]);
      assert(await page.evaluate(()=>document.documentElement.scrollWidth <= window.innerWidth));
      await page.setViewportSize({width:1280,height:840});
      await page.goto('/admin/federation');
      await page.waitForLoadState('networkidle');
      await page.getByLabel('Your domain').fill('partner.example');
      await page.getByLabel('Partner domain').fill('receiver.example');
      await page.getByLabel('Partner’s public IPv4').fill('203.0.113.9');
      const created = page.waitForResponse(r=>r.url()===api+'/pairing');
      await page.getByRole('button',{name:'Create code'}).click();
      assert.equal((await created).status(),200);
      const code = await page.getByLabel('Your code',{exact:true}).inputValue();
      const fingerprint = (await page.locator('.pairing bdi').innerText()).replaceAll(' ','');
      await page.reload();
      await expect(page.getByLabel('Your code',{exact:true})).toHaveValue(code);
      await page.setViewportSize({width:390,height:844});
      await page.screenshot({path:out+'/invitation.png',fullPage:true});
      assert(await page.evaluate(()=>document.documentElement.scrollWidth <= window.innerWidth));
      await page.setViewportSize({width:1280,height:840});
      const other = postgres(database.replace('lab_a','lab_receiver'));
      let peer: Partner;
      try {
        const site = drizzle(other,{schema});
        assert(await changePairing(site,receiverSecret,[],{
          action:'invite',from:'receiver.example',to:'partner.example',address:'203.0.113.8',
        }));
        const [invite] = await pendingInvites(site,receiverSecret);
        assert(invite);
        assert(await changePairing(site,receiverSecret,[],{action:'pair',id:invite.id,code,fingerprint}));
        peer = (await loadPeers(site,receiverSecret,[])).peers[0]!;
        await page.getByLabel('Partner’s code').fill(invite.code);
        await page.getByLabel('Partner’s fingerprint').fill(invite.fingerprint);
        await page.getByRole('button',{name:'Verify and pair'}).click();
      } finally { await other.end(); }
      const card = page.locator('form.card:not(.pairing)');
      await expect(card).toContainText('receiver.example');
      await expect(card).toContainText('Awaiting approval');
      await expect(card.getByRole('button',{name:'Enable sharing'})).toBeDisabled();
      const summary = await (await page.request.get(api)).text();
      assert(!summary.includes(peer.key.toString('hex')) && !summary.includes(code));
      console.log('OK UI pairing without environment keys, no default sharing');
      const send = async (data: unknown) => fetch(baseURL + '/api/federation/catalog',{
        method:'POST', headers:{ 'Content-Type':'application/json' }, body:JSON.stringify(data),
      });
      const query = issue(peer!,{action:'list',after:'',check:[]});
      assert.equal((await send({...query,proof:'0'.repeat(64)})).status,404);
      await card.getByRole('checkbox').first().check();
      await card.getByRole('button',{name:'Enable sharing'}).click();
      await expect(card).toContainText('Locally approved');
      const categoryId = await card.getByRole('checkbox').first().getAttribute('value');
      assert(categoryId);
      const tag = await page.request.post(baseURL+'/api/admin/tags',{data:{name:'Journal test',slug:'journal-test'}});
      assert(tag.ok());
      const tagId = (await tag.json()).id;
      const upload = await page.request.post(baseURL+'/api/torrents',{multipart:{
        tags:JSON.stringify([tagId,tagId,'5aafdc86-ce32-43a4-8eb9-2939cb117af6']),
        categoryId,torrent:{name:'example.torrent',mimeType:'application/x-bittorrent',buffer},
      }});
      assert(upload.ok(), 'Synthetic upload should succeed, got HTTP ' + upload.status());
      const sql = postgres(database.replace('lab_a','lab_receiver'));
      try {
        const receiver = drizzle(sql,{schema});
        await receiver.insert(schema.settings).values({key:'warrant_canary',value:JSON.stringify({
          statement:'Lab only',validDays:1,publishedAt:new Date().toISOString(),
        })});
        await receiver.insert(schema.categories).values({id:'target',name:'Review',slug:'review'});
        const remote = {...peer!, address:'127.0.0.1'};
        const [ready] = await receiver.select().from(schema.federationLinks);
        await changePolicy(receiver,[remote],{action:'activate', id:remote.id, generation:ready!.generation,
          exports:[],destination:'target'});
        const [link] = await receiver.select().from(schema.federationLinks);
        const web = postgres(database.replace('lab_a','lab_web'));
        try {
          const site = drizzle(web,{schema});
          const attached = await site.select().from(schema.torrentTags);
          assert.deepEqual(attached.map(row=>row.tagId),[tagId]);
          const [offer] = await site.select().from(schema.federationOutbox);
          assert.equal(offer?.revision,2n);
          const [current] = await site.select().from(schema.federationLinks);
          assert(current);
          const sender = {...peer,id:current.id,host:'receiver.example'};
          assert(await checkPartner(site,sender,current,(_,q)=>serve(receiver,peer.id,q)));
          // The stored address is unreachable. Hold the worker lease so that the
          // app's own scheduler cannot quarantine the link during the UI steps.
          const held=new Date(Date.now()+3600_000);
          await site.update(schema.federationLinks).set({leaseToken:randomUUID(),leaseUntil:held,canaryUntil:held});
        } finally { await web.end(); }
        assert(await checkPartner(receiver,remote,link!, (p,q)=>exchange(p,q,address.port)));
        await pull(receiver,remote,link!, (p,q)=>exchange(p,q,address.port));
        await changePolicy(receiver,[],{action:'pause',id:remote.id,generation:link!.generation,exports:[],destination:null});
        const [row] = await receiver.select().from(schema.torrents);
        assert.equal(row?.infoHash,normalizeTorrent(buffer).infoHash);
        assert.equal(row?.isApproved,false);
        assert.equal(row?.uploaderId,null);
        assert.equal(row?.torrentData?.includes('PRIVATE'),false);
        console.log('OK authenticated HTTPS transfer from a real upload to a separate moderation queue');
      } finally { await sql.end(); }
      const limited = await send(query);
      assert.equal(limited.status,429);
      assert.equal(limited.headers.get('retry-after'),'15');

      // Launch a second Nitro process on the same disposable database and
      // Redis namespace. Both must fail closed if replay checks time out.
      const otherSocket = createServer().listen(0,'127.0.0.1');
      await once(otherSocket,'listening');
      const otherAddress = otherSocket.address();
      assert(otherAddress && typeof otherAddress !== 'string');
      otherSocket.close();
      await once(otherSocket,'close');
      const replica = launch(false,otherAddress.port);
      const replicaURL = 'https://127.0.0.1:'+otherAddress.port;
      try {
        const ready = () => expect.poll(async () => fetch(replicaURL+'/api/health').then(r=>r.status).catch(()=>0),
          {timeout:12000}).toBe(200);
        const duplicate = () => fetch(replicaURL+'/api/federation/catalog',{
          method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(query),
        });
        await ready();
        assert.equal((await duplicate()).status,429);
        const cache = process.env.LAB_REDIS_CONTAINER ?? '';
        assert.match(cache,/^[a-f0-9]{64}$/);
        assert(process.env.REDIS_PASSWORD === new URL(database).password);
        // Start the interruption at a window boundary to exercise a delayed
        // first increment, not just an already expiring counter.
        await new Promise(resolve=>setTimeout(resolve,10_100));
        execFileSync('docker',['exec','-e','REDISCLI_AUTH',cache,'redis-cli','-e','CLIENT','PAUSE','2500','ALL'],
          {env:{...process.env,REDISCLI_AUTH:process.env.REDIS_PASSWORD}});
        const unavailable = await Promise.all([send(query),duplicate()]);
        for (const response of unavailable) {
          assert.equal(response.status,503);
          assert.equal(response.headers.get('x-trackarr-proof'),null);
          assert.equal(response.headers.get('retry-after'),'30');
        }
        await ready();
        assert.equal((await duplicate()).status,429);
        // Only inspect counters in the lab's disposable Redis instance.
        const ttl=execFileSync('docker',['exec','-e','REDISCLI_AUTH',cache,'redis-cli','-e','EVAL',
          `local keys=redis.call('keys','sender:ddos:detect:*')
           if #keys==0 then return 0 end
           for _,key in ipairs(keys) do
             if redis.call('ttl',key)==-1 then return -1 end
           end
           return 1`,'0'],
          {env:{...process.env,REDISCLI_AUTH:process.env.REDIS_PASSWORD},encoding:'utf8'});
        assert.equal(ttl.trim(),'1','request counters must expire even after a Redis interruption');
        console.log('OK request counters expire after a Redis interruption at a window boundary');
        console.log('OK two Nuxt replicas share request limits, Redis interruption denies both, recovery keeps the limit');
      } finally { await stop(replica); }
      await page.context().addCookies([{name:'trackarr_locale',value:'fr',url:baseURL}]);
      await page.goto('/admin/federation');
      await page.waitForLoadState('networkidle');
      await expect(card).toContainText('Autorisé localement');
      await page.evaluate(() => window.scrollTo(0,0));
      await checkArt('union');
      const pilot=page.locator('details.pilot');
      await pilot.locator('summary').click();
      await expect(pilot.locator('[data-hint=peerScopes]')).toBeVisible();
      await pilot.locator('select').selectOption(categoryId);
      await pilot.getByRole('button',{name:'Proposer aux administrateurs'}).click();
      await expect(pilot).toContainText('Retirer la proposition');
      await pilot.screenshot({path:out+'/peer-admin-fr.png'});
      const profileDb=postgres(database.replace('lab_a','lab_web'));
      const profile=await profileDb`select id from users limit 1`;
      const actions=await profileDb`select metadata from admin_actions where action='federation.peer_scope.open'`.finally(()=>profileDb.end());
      assert.equal(actions.length,1);
      await page.goto('/users/'+profile[0]!.id+'?edit=1');
      const choices=page.locator('.peer-choices');
      await expect(choices.locator('[data-hint=peerChoice]')).toBeVisible();
      await expect(choices).toContainText('receiver.example');
      await expect(choices.locator('.notice')).toHaveCount(0);
      await choices.getByRole('button',{name:'Voir les conditions'}).click();
      await expect(choices).toContainText('30 secondes');
      await expect(choices.locator('.ratio-rule')).toBeVisible();
      await expect(choices.locator('.ratio-rule')).toContainText('ne compteront pas pour votre ratio');
      await choices.screenshot({path:out+'/peer-member-fr.png'});
      await choices.getByRole('button',{name:'Participer à l’essai local'}).click();
      await expect(choices).toContainText('Retirer mon accord');
      await page.context().addCookies([{name:'trackarr_locale',value:'ar',url:baseURL}]);
      await page.setViewportSize({width:390,height:900});
      await page.reload();
      await expect(choices).toContainText('سحب الموافقة');
      await expect(choices.locator('.ratio-rule')).toContainText('الأثر على نسبة المشاركة');
      await expect(page.locator('html')).toHaveAttribute('dir','rtl');
      await choices.screenshot({path:out+'/peer-member-ar.png'});
      assert(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth));
      await choices.getByRole('button',{name:'سحب الموافقة'}).click();
      await expect(choices).toContainText('عرض الشروط');
      // Check real available offers with the same signed cookie before and
      // after demotion. A withdrawn choice must never reveal other offers.
      const pilotDb=postgres(database.replace('lab_a','lab_web'));
      const account=profile[0]!.id;
      const choiceApi=baseURL+'/api/users/me/peer-choices';
      const command=(data:Record<string,unknown>)=>page.request.post(choiceApi,{data});
      try {
        const [offer]=await (await command({action:'list'})).json();
        assert(offer && !offer.choice);
        const join={action:'join',scope:offer.scope,notice:pilotNotice,confirm:true};
        const [enrolled]=await (await command(join)).json();
        assert(enrolled.choice);
        // Staff access waiting for two-factor: the choice stays withdrawable,
        // without a way to join. Settings are cached, so restart around it.
        const restart=async()=>{ await stop(); app=launch(); await healthy(); };
        await pilotDb`insert into settings(key,value) values('staff_two_factor_required','true')
          on conflict (key) do update set value=excluded.value`;
        await restart();
        assert.equal((await command(join)).status(),403);
        await page.reload();
        await expect(choices.getByRole('button',{name:'سحب الموافقة'})).toBeVisible();
        await expect(choices.getByRole('button',{name:'عرض الشروط'})).toHaveCount(0);
        await pilotDb`delete from settings where key='staff_two_factor_required'`;
        await restart();
        for(const moderator of [true,false]) {
          await pilotDb`update users set is_admin=false, is_moderator=${moderator} where id=${account}`;
          const own=await (await command({action:'list'})).json();
          assert.deepEqual(own.map((o:{choice:string})=>o.choice),[enrolled.choice]);
          assert.equal((await command(join)).status(),403);
        }
        await page.reload();
        await expect(choices.getByRole('button',{name:'سحب الموافقة'})).toBeVisible();
        await expect(choices.getByRole('button',{name:'عرض الشروط'})).toHaveCount(0);
        await choices.screenshot({path:out+'/peer-former-admin.png'});
        const withdrawal=await command({action:'leave',choice:enrolled.choice});
        assert.equal(withdrawal.status(),200);
        assert.deepEqual(await withdrawal.json(),[]);
        assert.deepEqual(await (await command({action:'list'})).json(),[]);
        assert.equal((await pilotDb`select id from federation_peer_choices where user_id=${account}`).length,0);
        console.log('OK admin-only trial, demotion, moderator denial and private withdrawal');
      } finally {
        await pilotDb`update users set is_admin=true, is_moderator=false where id=${account}`;
        await pilotDb.end();
      }
      await page.context().addCookies([{name:'trackarr_locale',value:'fr',url:baseURL}]);
      await page.setViewportSize({width:1280,height:840});
      await page.goto('/admin/federation');
      await page.waitForLoadState('networkidle');
      console.log('OK admin opt-in and separate admin profile choice, disclosure, withdrawal, mobile Arabic');
      await page.locator('a[href="/admin/coverage"]').click();
      const diagnosis=page.locator('.coverage article[data-state="single"]');
      await expect(diagnosis).toContainText(normalizeTorrent(buffer).infoHash);
      await expect(page.locator('[data-hint="coverage"]')).toBeVisible();
      const search=page.locator('.coverage input[type=search]');
      await search.fill('unknown-sample');
      await search.press('Enter');
      await expect(page.locator('.coverage')).toContainText('Aucun résultat');
      await search.fill(normalizeTorrent(buffer).infoHash.slice(0,12));
      await search.press('Enter');
      await expect(diagnosis).toBeVisible();
      for (const locale of ['fr','ar']) {
        await page.context().addCookies([{name:'trackarr_locale',value:locale,url:baseURL}]);
        await page.reload();
        await expect(diagnosis).toBeVisible();
        for (const width of [1280,390]) {
          await page.setViewportSize({width,height:900});
          await page.locator('.coverage').screenshot({path:out+'/coverage-'+locale+'-'+width+'.png'});
          assert(await page.evaluate(()=>document.documentElement.scrollWidth <= window.innerWidth));
        }
      }
      await page.context().addCookies([{name:'trackarr_locale',value:'fr',url:baseURL}]);
      await page.setViewportSize({width:1280,height:840});
      await page.goto('/admin/federation');
      await page.waitForLoadState('networkidle');
      console.log('OK real unprotected listing, keyboard search and mobile copy monitoring in French and Arabic');
      // Display two records from one case. Exercise the real refusal path for
      // this unknown ID. The five-database suite queues genuine mandates.
      const absent='7271dca4-158a-48c3-8c63-7617ac52f7cd';
      await page.route('**/api/admin/federation/monitor',route=>{
        if (route.request().postDataJSON().action!=='list') return route.continue();
        return route.fulfill({json:{total:2,verified:0,attention:2,next:null,
          rows:['c','d'].map(letter=>({hash:letter.repeat(40),id:absent,scope:'mandate',
            name:null,visible:false,confirmed:null,copies:1,state:'lost'}))}});
      });
      await page.goto('/admin/coverage');
      await page.locator('.batch input').check();
      const request=page.locator('.batch button');
      await expect(request).toContainText('· 1');
      await request.click();
      await expect(page.locator('.coverage [role=status]')).toContainText('Refus 1');
      await expect(page.locator('.coverage article a').first()).toHaveAttribute('href','/admin/succession?focus='+absent);
      await page.unroute('**/api/admin/federation/monitor');
      await page.goto('/admin/federation');
      await page.waitForLoadState('networkidle');
      await limits.locator('summary').click();
      await expect(limits).toContainText('Limites de transfert');
      await expect(limits).toContainText('Partenaires en attente');
      await page.setViewportSize({width:390,height:2080});
      await page.evaluate(()=>window.scrollTo(0,0));
      await limits.screenshot({path:out+'/capacity-fr.png'});
      assert(await page.evaluate(()=>document.documentElement.scrollWidth <= window.innerWidth));
      await limits.locator('summary').click();
      await page.setViewportSize({width:1280,height:840});
      await card.getByRole('button',{name:'Vérifier en local'}).click();
      const preview = card.getByRole('region',{name:'Aperçu du partage'});
      await expect(preview).toContainText('Contrôle terminé · 1');
      await expect(preview).toContainText('Journal local · 0 à ajouter, 0 à retirer');
      await expect(preview).toContainText('Espace conseillé');
      await expect(preview).toContainText('même si leur copie est refusée');
      await expect(preview).toContainText('Copies valides · 1');
      await page.evaluate(() => window.scrollTo(0,0));
      await page.screenshot({path:out+'/desktop.png',fullPage:true});
      await page.setViewportSize({width:390,height:844});
      await page.screenshot({path:out+'/mobile.png',fullPage:true});
      assert(await page.evaluate(()=>document.documentElement.scrollWidth <= window.innerWidth));
      const delayed = postgres(database.replace('lab_a','lab_web'));
      try {
        const site = drizzle(delayed,{schema});
        await site.update(schema.federationLinks).set({
          failureKind:'overload',failureCount:2,failedAt:new Date(Date.now()-125_000),
          retryAt:new Date(Date.now()+60_000),
        });
        await page.reload();
        await expect(card.locator('.retry')).toContainText('Transfert différé');
        await expect(card.locator('.retry')).toContainText('En attente depuis 2 min');
        await expect(card.locator('.retry')).toContainText('Nouvel essai');
        assert(await page.evaluate(()=>document.documentElement.scrollWidth <= window.innerWidth));
        await card.locator('.retry').screenshot({path:out+'/retry-fr.png'});
        await site.update(schema.federationLinks).set({failureKind:null,failureCount:0,failedAt:null,retryAt:null});
      } finally { await delayed.end(); }
      await page.reload();
      await page.waitForLoadState('networkidle');
      await card.getByRole('button',{name:'Vérifier en local'}).click();
      await expect(preview).toContainText('Contrôle terminé · 1');
      await card.getByRole('checkbox').first().uncheck();
      await expect(preview).not.toContainText('Contrôle terminé');
      await expect(preview).toContainText('−1');
      await card.getByRole('checkbox').first().check();
      await card.getByRole('button',{name:'Suspendre les échanges'}).click();
      await expect(card).toContainText('En pause');
      assert.deepEqual(await (await page.request.post(baseURL+'/api/users/me/peer-choices',{data:{action:'list'}})).json(),[]);
      await page.context().addCookies([{name:'trackarr_locale',value:'ar',url:baseURL}]);
      await page.reload();
      await page.waitForLoadState('networkidle');
      await card.getByRole('button',{name:'تحقق محليًا'}).click();
      await expect(card.locator('.checks')).toContainText('اكتمل الفحص');
      assert(await page.evaluate(()=>document.documentElement.scrollWidth <= window.innerWidth));
      await card.locator('.preview').screenshot({path:out+'/preview-ar.png'});
      await page.setViewportSize({width:1280,height:900});
      await card.getByRole('button',{name:'تحقق محليًا'}).click();
      await expect(card.locator('.checks')).toContainText('اكتمل الفحص');
      assert(await page.evaluate(()=>document.documentElement.scrollWidth <= window.innerWidth));
      await card.locator('.preview').screenshot({path:out+'/preview-ar-desktop.png'});
      await page.setViewportSize({width:390,height:844});
      await page.context().addCookies([{name:'trackarr_locale',value:'fr',url:baseURL}]);
      await page.reload();
      await page.waitForLoadState('networkidle');
      const reactivation=page.waitForResponse(r=>r.url()===api && r.request().method()==='POST');
      await card.getByRole('button',{name:'Autoriser le partage'}).click();
      assert.equal((await reactivation).status(),200);
      await expect(card).toContainText('Autorisé localement');
      assert.equal((await page.request.delete(baseURL+'/api/admin/canary')).status(),200);
      assert.equal((await publish()).status(),200);
      await page.reload();
      await page.waitForLoadState('networkidle');
      await expect(card).toContainText('Suspension liée au canary');
      await expect(card.getByRole('button',{name:'Vérifier et rétablir le lien'})).toBeVisible();
      await page.evaluate(() => window.scrollTo(0,0));
      await checkArt('canary');
      await page.screenshot({path:out+'/canary.png',fullPage:true});
      await page.getByRole('button',{name:'Redevenir indépendant'}).click();
      await expect(card).toHaveCount(0);
      await page.reload();
      await expect(page.locator('.summary')).toContainText('Indépendant');
      await expect(card).toHaveCount(0);
      console.log('OK admin session, opt-in, request limit, mobile layout, pause, independent after reload');
      await stop();
      app = launch();
      await healthy();
      const state = await page.request.get(api);
      assert.equal(state.status(),200);
      const restored = await state.json();
      assert.deepEqual(restored.links,[]);
      assert.deepEqual(restored.invitations,[]);
      assert.equal((await send(issue(peer,{action:'list',after:'',check:[]}))).status,404);
      console.log('OK clean restart after exit, previous peer no longer authorized');
      for (const locale of ['en','fr','es','de','it','ru','ja','zh','ar']) {
        await page.context().addCookies([{name:'trackarr_locale',value:locale,url:baseURL}]);
        await page.goto('/admin/federation');
        const messages = JSON.parse(readFileSync('i18n/locales/'+locale+'/federation.json','utf8')).federation;
        await expect(page.locator('.summary h2')).toHaveText(messages.independent);
        await expect(page.locator('html')).toHaveAttribute('dir',locale==='ar' ? 'rtl' : 'ltr');
        await checkArt('independent');
        if (locale==='ar' || locale==='fr') {
          await page.evaluate(() => window.scrollTo(0,0));
          await page.screenshot({path:out+'/independent-'+locale+'.png',fullPage:true});
          await page.setViewportSize({width:1280,height:840});
          await page.locator('.summary').screenshot({path:out+'/hero-'+locale+'.png'});
          await page.setViewportSize({width:390,height:844});
        }
      }
      console.log('OK three WebP scenes, nine mobile locales and RTL direction');
      // Separate the nine page loads from the burst of role checks. Both use
      // the same loopback IP and Redis survives the application restarts.
      await new Promise(resolve => setTimeout(resolve, 10_100));
      const roles = postgres(database.replace('lab_a','lab_web'));
      try {
        const site = drizzle(roles,{schema});
        const deny = async (status:number) => {
          assert.equal((await page.request.get(api)).status(),status);
          // A former admin may still list the choices they made: none here.
          const own=await command({action:'list'});
          assert.equal(own.status(),status===403 ? 200 : status);
          if (status===403) assert.deepEqual(await own.json(),[]);
          for (const path of ['', '/pairing','/preview','/succession','/protection','/capacity','/monitor','/peer-scopes']) {
            assert.equal((await page.request.post(api+path,{data:{action:'leave'}})).status(),status);
          }
        };
        await stop();
        app = launch(true);
        await healthy();
        await deny(404);
        await stop();
        app = launch();
        await healthy();
        assert.equal((await page.request.get(api)).status(),200);
        console.log('OK authenticated admin denied in demo mode only');
        for (const isModerator of [true,false]) {
          await site.update(schema.users).set({ isAdmin:false, isModerator });
          await deny(403);
        }
        await site.update(schema.users).set({ isAdmin:true, sessionVersion:200 });
        await deny(401);
        console.log('OK moderator, ordinary member and revoked session denied on all federation admin endpoints');
      } finally { await roles.end(); }
    } finally { await browser.close(); }
  } finally {
    await stop();
    if (panic && scratch) {
      panic.checkRedaction(Buffer.concat(logs).toString(), 'Nuxt output');
      assert.equal(readdirSync(scratch).length,0,'Unexpected temporary files');
      rmdirSync(scratch);
      console.log('OK application logs and isolated temporary directory');
    }
  }
}

await exercise(false);
if (process.env.LAB_RARITY_UI !== '1' && process.env.LAB_PANIC !== '1') await exercise(true);
