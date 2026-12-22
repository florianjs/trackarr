import assert from 'node:assert/strict';
import { spawn, type ChildProcess } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { once } from 'node:events';
import { readFileSync } from 'node:fs';
import { createConnection, createServer, type Socket } from 'node:net';
import { setTimeout as sleep } from 'node:timers/promises';
import { drizzle } from 'drizzle-orm/postgres-js';
import postgres from 'postgres';
import Redis from 'ioredis';
import * as schema from '../../../server/db/schema';
import { parsePartners } from '../../../server/federation/protocol';
import { generateApiKey } from '../../../server/utils/apiKey';
import { port, secret, stop } from '../v1/cluster';
import type { splitLab } from './split';

const loopback = '127.0.0.1';
const url = process.env.DATABASE_URL ?? '';
assert.match(url, /^postgres:\/\/postgres:[a-f0-9]{48}@127\.0\.0\.1:\d+\/lab_a$/);
assert.match(process.env.REDIS_URL ?? '', /^redis:\/\/127\.0\.0\.1:\d+$/);
assert(process.env.REDIS_PASSWORD===new URL(url).password);

export type Name = 'a' | 'b' | 'c';

// Use the normal invalidation path on the launcher's disposable Redis only.
export async function coldTorrents(sites:Site[]) {
  const redis=new Redis(process.env.REDIS_URL!,{password:process.env.REDIS_PASSWORD,maxRetriesPerRequest:1});
  try {
    for(const {name} of sites) {
      const channel='partition-'+name+':tracker:invalidate';
      assert(await redis.publish(channel,'torrents')>0,'Missing lab tracker subscriber');
    }
  } finally { await redis.quit(); }
}
export function databaseFor(name:Name|'sync'|'d'|'e') {
  const database=url.replace(/lab_a$/,'lab_'+name);
  const sql = postgres(database,{max:6,onnotice:()=>{}});
  return {database,sql,db:drizzle(sql,{schema})};
}
export function site(name:Name, config:string) {
  const peers = parsePartners(config);
  const apiKey = generateApiKey();
  const passkey = randomBytes(16).toString('hex');
  return {name,config,...databaseFor(name),peers,apiKey,passkey,owner:secret().slice(0,32)};
}
export type Site = ReturnType<typeof site>;

export async function launch(sites:Site[], children:ChildProcess[], load=false, instrument=false,
  split?:ReturnType<typeof splitLab>) {
  const trackers = new Map<Name,string>();
  const journals = new Map<Name,()=>Promise<unknown>>();
  const ports = new Map<Site,number>();
  let internal = 0, announce = '';
  async function ready(child:ChildProcess, address:string) {
    for (let attempt=0; attempt<100; attempt++) {
      const response = await fetch(address,{signal:AbortSignal.timeout(2000)}).catch(()=>null);
      if (response?.ok) {
        await response.arrayBuffer();
        return;
      }
      assert.equal(child.exitCode,null,'Local service exited');
      await sleep(100);
    }
    assert.fail('Local service unavailable');
  }
  for (const target of sites) {
    const token = secret();
    const env = {
      PATH:process.env.PATH,NODE_ENV:'production',DATABASE_URL:target.database,DB_SSL:'false',
      IP_HASH_SECRET:secret(),REDIS_URL:process.env.REDIS_URL,REDIS_PASSWORD:process.env.REDIS_PASSWORD,
      REDIS_KEY_PREFIX:'partition-'+target.name+':',TRACKER_INTERNAL_TOKEN:token,
    };
    if (target.name==='a' || load) {
      const http = await port();
      internal = await port();
      announce = 'http://127.0.0.1:'+http+'/announce';
      trackers.set(target.name,announce);
      const build=instrument?'announce-lab/release':load?'release':'debug';
      const tracker = split ? await split.start(target.name,http,internal,env)
        : spawn('tracker/target/'+build+'/trackarr-tracker',[],{stdio:'ignore',env:{
        ...env,TRACKER_HTTP_PORT:String(http),TRACKER_INTERNAL_PORT:String(internal),
        TRACKER_LOOPBACK_ONLY:'true',RUST_LOG:'error',
      }});
      children.push(tracker);
      await ready(tracker,'http://127.0.0.1:'+internal+'/health');
      if(instrument) {
        const url='http://127.0.0.1:'+internal+'/internal/lab/reads';
        const denied=await fetch(url,{method:'POST',redirect:'error',signal:AbortSignal.timeout(2000)});
        assert.equal(denied.status,401);
        journals.set(target.name,async ()=>{
          const res=await fetch(url,{method:'POST',redirect:'error',signal:AbortSignal.timeout(3000),
            headers:{authorization:'Bearer '+token}});
          assert(res.ok);
          return res.json();
        });
      }
    }
    // Start the applications with empty link tables. No admin API wake is
    // issued. Only the test driver schedules work, with loopback overrides.
    assert.equal((await target.db.select().from(schema.federationLinks)).length,0);
    const web = await port();
    const app = spawn(process.execPath,['.output/server/index.mjs'],{stdio:'ignore',env:{
      ...env,HOST:loopback,PORT:String(web),NUXT_APP_SECRET:secret(),UPDATE_CHECK:'false',
      NITRO_SSL_CERT:readFileSync(process.env.NODE_EXTRA_CA_CERTS!,'utf8'),
      NITRO_SSL_KEY:readFileSync(process.env.LAB_KEY!,'utf8'),
      FEDERATION_PEERS:target.config,TRACKARR_DEMO:'false',FEDERATION_DISABLED:'false',
      NUXT_PUBLIC_TRACKER_HTTP_URL:announce,
      TRACKER_INTERNAL_URL:'http://127.0.0.1:'+internal,
    }});
    children.push(app);
    await ready(app,'https://127.0.0.1:'+web+'/api/health');
    ports.set(target,web);
  }
  return {announce:trackers.get('a')!,ports,trackers,journals};
}

// The TCP forwarder is dedicated to A dialing B. During a partition it
// consumes the ClientHello without forwarding or replying. No TLS termination,
// short synthetic timeout or change to the reverse route.
export async function relay(destination:number) {
  let blocked = false, dropped = 0, forwarded = 0;
  const sockets = new Set<Socket>();
  const server = createServer(client=>{
    sockets.add(client);
    client.on('close',()=>sockets.delete(client));
    client.on('error',()=>client.destroy());
    if (blocked) {
      client.once('data',()=>{ dropped++; });
      client.resume();
      return;
    }
    const upstream = createConnection(destination,loopback);
    sockets.add(upstream);
    upstream.on('error',()=>client.destroy());
    upstream.on('close',()=>{ sockets.delete(upstream); client.destroy(); });
    client.on('close',()=>upstream.destroy());
    client.pipe(upstream).pipe(client);
    forwarded++;
  }).listen(0,loopback);
  await once(server,'listening');
  const bound = server.address();
  assert(bound && typeof bound!=='string');
  return {
    port:bound.port,
    partition(value:boolean) { blocked=value; },
    counts:()=>({dropped,forwarded}),
    async close() {
      const closed = once(server,'close');
      server.close();
      for (const socket of sockets) socket.destroy();
      await closed;
    },
  };
}

export async function shutdown(children:ChildProcess[],sites:Site[]) {
  await Promise.all(children.map(stop));
  await Promise.all(sites.map(s=>s.sql.end()));
}
