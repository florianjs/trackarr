import assert from 'node:assert/strict';
import { spawn, type ChildProcess } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { setTimeout as sleep } from 'node:timers/promises';
import bencode from 'bencode';
import { users } from '../../../server/db/schema';
import { generateApiKey } from '../../../server/utils/apiKey';
import { port, secret, stop } from './cluster';
import { samples, type Site } from './fixture';

export async function testMembers(d:Site,e:Site) {
  const processes:ChildProcess[]=[];
  const sample=samples[0]!;
  async function launch(target:Site) {
    const name=target.name;
    const passkey=randomBytes(16).toString('hex');
    const apiKey=generateApiKey();
    await target.site.insert(users).values({id:'member-'+name,username:'reader-'+name,apiKey,passkey});
    const http=await port(),internal=await port(),web=await port();
    const env={PATH:process.env.PATH,NODE_ENV:'production',DATABASE_URL:target.url,DB_SSL:'false',
      IP_HASH_SECRET:secret(),REDIS_URL:process.env.REDIS_URL,REDIS_PASSWORD:process.env.REDIS_PASSWORD,
      REDIS_KEY_PREFIX:'v1-'+name+':',REDIS_COMMAND_TIMEOUT_MS:'1000'};
    const announce='http://127.0.0.1:'+http+'/announce';
    const base='http://127.0.0.1:'+web;
    const tracker=spawn('tracker/target/debug/trackarr-tracker',[],{stdio:'inherit',env:{...env,
      TRACKER_HTTP_PORT:String(http),TRACKER_INTERNAL_PORT:String(internal),TRACKER_LOOPBACK_ONLY:'true',RUST_LOG:'error'}});
    processes.push(tracker);
    const app=spawn(process.execPath,['.output/server/index.mjs'],{stdio:'inherit',env:{...env,
      HOST:'127.0.0.1',PORT:String(web),NUXT_APP_SECRET:target.key,NUXT_PUBLIC_TRACKER_HTTP_URL:announce,
      UPDATE_CHECK:'false',TRACKARR_DEMO:'false',FEDERATION_DISABLED:'true'}});
    processes.push(app);
    for (const url of [base+'/api/health','http://127.0.0.1:'+internal+'/health']) {
      for (let i=0; ;i++) {
        const ready=await fetch(url).catch(()=>null);
        if (ready?.ok) break;
        assert(i<120 && app.exitCode===null && tracker.exitCode===null,'service unavailable '+name);
        await sleep(200);
      }
    }
    const response=await fetch(base+'/api/torrents/'+sample.hash+'/download',{headers:{authorization:'Bearer '+apiKey}});
    assert.equal(response.status,200,'download '+name);
    const file=Buffer.from(await response.arrayBuffer());
    const expected=announce+'?passkey='+passkey;
    assert(file.equals(Buffer.from(bencode.encode({announce:expected,info:sample.info}))),'personalized file '+name);
    const encoded=sample.hash.replace(/../g,byte=>'%'+byte);
    async function request(left:number) {
      const t=performance.now();
      const result=await fetch(expected+'&info_hash='+encoded+'&peer_id=-TR4000-123456789012&port=6881&left='+left+'&compact=1');
      const body=Buffer.from(await result.arrayBuffer());
      const elapsedMs=Math.round(performance.now()-t);
      assert(result.ok && body.includes('interval'),'Rust announce '+name);
      const stats=bencode.decode(body);
      assert.equal(stats.peers.length,0);
      return {elapsedMs,seeders:Number(stats.complete),leechers:Number(stats.incomplete)};
    }
    return {request,passkey};
  }
  try {
    const left=await launch(d);
    const right=await launch(e);
    assert.notEqual(left.passkey,right.passkey);
    const D=await left.request(0);
    const E=await right.request(sample.info.length);
    assert.equal(D.seeders,1);
    assert.equal(E.seeders,0);
    assert.equal(E.leechers,1);
    console.log('Isolated Rust announces',D,E);
    return {D,E};
  } finally { await Promise.all(processes.map(stop)); }
}
