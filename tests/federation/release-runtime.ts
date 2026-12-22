// Extended L02 rehearsal. Both applications use the same isolated database,
// with every real link already paused. Only loopback HTTP calls are issued.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { randomBytes } from 'node:crypto';
import { createServer } from 'node:net';
import { resolve } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import * as current from '../../server/federation/protocol';

export async function rehearseRuntime(database:string, write:()=>Promise<void>) {
  const prior=process.env.LAB_PREVIOUS!;
  assert.match(prior,/^e2e-results\/federation\/release\/previous\.[A-Za-z0-9]+$/);
  assert.match(database,/^postgres:\/\/lab_app:[a-f0-9]{48}@127\.0\.0\.1:\d+\/lab_b$/);
  assert.match(process.env.REDIS_URL??'',/^redis:\/\/127\.0\.0\.1:\d+$/);
  const old:typeof current=await import(resolve(prior,'server/federation/protocol.ts'));
  assert.equal(old.CATALOGUE_PROFILE,current.CATALOGUE_PROFILE);
  const key=randomBytes(32).toString('hex');
  const spec='a.example@8.8.8.8@'+key;
  const [partner]=current.parsePartners(spec);
  assert(partner);
  const secret=randomBytes(32).toString('hex');
  for (const [dir,disabled] of [['.',false],[prior,true],[prior,false],['.',true]] as const) {
    const socket=createServer().listen(0,'127.0.0.1');
    await once(socket,'listening');
    const address=socket.address();
    assert(address && typeof address!=='string');
    socket.close();
    await once(socket,'close');
    const base='http://127.0.0.1:'+address.port;
    const child=spawn(process.execPath,['.output/server/index.mjs'],{
      cwd:dir,stdio:'inherit',env:{
        PATH:process.env.PATH, NODE_ENV:'production', HOST:'127.0.0.1', PORT:String(address.port),
        DATABASE_URL:database, DB_SSL:'false', NUXT_APP_SECRET:secret, IP_HASH_SECRET:secret,
        REDIS_KEY_PREFIX:randomBytes(8).toString('hex')+':',
        REDIS_URL:process.env.REDIS_URL, REDIS_PASSWORD:process.env.REDIS_PASSWORD,
        TRACKARR_DEMO:'false',UPDATE_CHECK:'false', FEDERATION_DISABLED:String(disabled), FEDERATION_PEERS:spec,
      }});
    try {
      const start=Date.now();
      while (true) {
        const response=await fetch(base+'/api/health',{signal:AbortSignal.timeout(2000)}).catch(()=>null);
        if (response?.ok) break;
        assert(child.exitCode===null && Date.now()-start<20000,'App failed to start');
        await sleep(100);
      }
      const post=(body:unknown)=>fetch(base+'/api/federation/catalog',{
        method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(body),signal:AbortSignal.timeout(5000),
      });
      // Each live server receives the other build's actual request. Keep
      // its proof intact when testing missing and unsupported profiles.
      const peer=dir==='.'?old:current;
      const message=peer.issue(partner,{action:'canary'});
      for (const profile of [undefined,'catalogue-v2']) {
        assert.equal((await post({...message,profile})).status,404);
      }
      const response=await post(message);
      assert.equal(response.status,disabled?404:200);
      if (!disabled) {
        const body=await response.text();
        assert.equal(response.headers.get('x-trackarr-proof'),peer.responseProof(partner,message.nonce,body));
        assert(JSON.parse(body).expires>Date.now());
      }
      await write();
      console.log('OK HTTP',dir==='.'?'candidate':'previous',disabled?'isolated':'matching profile only',
        'ready in',Date.now()-start,'ms, local write retained');
    } finally {
      if (child.exitCode===null && child.signalCode===null) {
        const exit=once(child,'exit');
        child.kill();
        await exit;
      }
    }
  }
}
