import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import { expect, type Page } from './playwright';
import { drizzle } from 'drizzle-orm/postgres-js';
import postgres from 'postgres';
import Redis from 'ioredis';
import * as schema from '../../server/db/schema';
import { collectSources } from '../../server/utils/sourceWatch';
import { HOUR } from '../../shared/utils/sourceWatch';

export async function rarityUI(page:Page, baseURL:string, url:string) {
  assert.match(url, /^postgres:\/\/postgres:[a-f0-9]{48}@127\.0\.0\.1:\d+\/lab_web$/);
  assert.match(process.env.REDIS_URL ?? '', /^redis:\/\/127\.0\.0\.1:\d+$/);
  assert(!process.env.REDIS_SENTINELS);
  const { redis, connectRedis } = await import('../../server/redis/client');
  const { sourcePulse, sourceReadings } = await import('../../server/redis/cache');
  const connection = postgres(url);
  const site = drizzle(connection,{schema});
  const out = 'e2e-results/federation/preservation';
  mkdirSync(out,{recursive:true});
  const admin = baseURL + '/api/admin/rarity';
  const calls = baseURL + '/api/reseed';
  const locale = (value:string) => page.context().addCookies([{name:'trackarr_locale',value,url:baseURL}]);
  async function capture(name:string) {
    await page.waitForLoadState('networkidle');
    await page.screenshot({path:out+'/'+name+'.png',fullPage:true});
    assert(await page.evaluate(()=>document.documentElement.scrollWidth <= window.innerWidth));
  }
  try {
    assert.equal((await fetch(calls)).status,401);
    assert.equal((await fetch(admin,{method:'POST',headers:{'Content-Type':'application/json'},body:'{}'})).status,401);
    const [user] = await site.select({id:schema.users.id}).from(schema.users);
    const names = ['Atlas des océans','Au large des îles Féroé','Cartes des marées'];
    const hashes = names.map((_,i)=>String(i+1).repeat(40));
    const snapshot = (at:number) => writeFileSync(out+'/test-report.json',JSON.stringify({
      at,volumes:[
        {id:'ouest',used:768000000,quota:2147483648,rate:1048576,status:'ready'},
        {id:'nord',used:768000000,quota:1073741824,rate:524288,status:'draining'},
      ],
      proofs:[{hash:hashes[2],size:768000000,volume:'ouest',checked:at,expires:at+86400000}],
    }));
    snapshot(Date.now()-151000);
    await site.insert(schema.torrents).values(names.map((name,i)=>({
      id:'sample-'+i,uploaderId:user!.id,name,infoHash:hashes[i]!,size:256000000*(i+1),
      isApproved:true,torrentData:Buffer.from('metadata only'),
    })));
    await locale('fr');
    await page.goto('/admin/rarity');
    await expect(page.getByText(/Rapport de conservation indisponible/)).toBeVisible();
    await page.getByRole('button',{name:'Démarrer le suivi'}).click();
    await expect(page.getByRole('button',{name:'Suspendre le suivi'})).toBeVisible();
    // The app has no tracker here. Hold its collector's claim, or its next tick
    // would reset the synthetic history.
    const claims = new Redis(process.env.REDIS_URL!,{password:process.env.REDIS_PASSWORD});
    await claims.set('sender:job:source-watch','lab','EX',3600);
    await claims.quit();
    const end = Date.now();
    const start = end - 7*HOUR;
    await connectRedis();
    await redis.hset('tracker:stats',{peers:12,updatedAt:start});
    assert.equal(await sourcePulse(),null);
    await redis.hset('tracker:swarms',hashes[0]!,'invalid');
    await assert.rejects(sourceReadings(hashes),/Invalid swarm count/);
    for (let now=start; now<=end; now+=120_000) {
      await redis.hset('tracker:stats','updatedAt',now);
      if (now===start || now===start+3*HOUR) {
        for (const [i,hash] of hashes.entries()) {
          await redis.hset('tracker:swarms',hash,(now===start ? 2 : i)+':3');
          await redis.hset('stats:'+hash,'completed',now===start ? 0 : 1);
        }
      }
      await collectSources(site,{
        status:async()=>({published:true,uptimeSeconds:3600+(now-start)/1000,updatedAt:(await sourcePulse())!}),
        counts:sourceReadings,
      },now);
    }
    console.log('OK Redis pulse, missing hash, malformed count and partial downloads excluded');
    snapshot(Date.now());
    await page.reload();
    await expect(page.locator('article[data-alert]')).toHaveCount(3);
    await page.getByRole('button',{name:'Volumes de conservation',exact:true}).click();
    await expect(page.locator('progress')).toHaveCount(2);
    await expect(page.locator('article').last()).toContainText('Copies contrôlées 1');
    await expect(page.locator('article').last()).toContainText('Copie contrôlée');
    await page.locator('.tools select').selectOption('copies');
    await expect(page.locator('article').last()).toContainText('Cartes des marées');
    await capture('admin-fr');
    await expect(page.locator('article[data-alert=true]')).toHaveCount(2);
    await page.getByRole('button',{name:'Publier un appel de 24 h'}).first().click();
    await expect(page.getByRole('button',{name:'Retirer l’appel'})).toBeVisible();
    await locale('ar');
    await page.setViewportSize({width:390,height:844});
    await page.reload();
    await expect(page.locator('article button[aria-pressed=true]')).toHaveCount(1);
    await page.locator('section.card button[aria-expanded=false]').first().click();
    await expect(page.locator('progress')).toHaveCount(2);
    await capture('admin-ar');
    console.log('OK admin opt-in, two alerts, one published call, desktop FR and mobile AR');
    await site.update(schema.users).set({isAdmin:false,isModerator:false});
    assert.equal((await page.request.post(admin,{data:{action:'toggle',enable:false}})).status(),403);
    const response = await page.request.get(calls);
    assert.equal(response.status(),200);
    assert.deepEqual(await response.json(),[{name:names[0],hash:hashes[0]}]);
    await locale('fr');
    await page.goto('/torrents');
    await expect(page.locator('.volume')).toHaveCount(0);
    await page.locator('[data-reseed] button[aria-expanded=false]').click();
    await expect(page.locator('[data-reseed] a')).toHaveAttribute('href','/torrents/'+hashes[0]);
    await capture('member-fr');
    await site.update(schema.users).set({isAdmin:true});
    await page.goto('/admin/rarity');
    await page.getByRole('button',{name:'Retirer l’appel'}).click();
    await expect(page.locator('article button[aria-pressed=false]')).toHaveCount(2);
    assert.deepEqual(await (await page.request.get(calls)).json(),[]);
    console.log('OK anonymous 401, member admin operation 403, member link FR and withdrawal');
  } finally {
    redis.disconnect();
    await connection.end();
  }
}
