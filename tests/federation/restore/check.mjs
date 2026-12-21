// Real HTTP checks inside a container with loopback only. No cookie, key or
// tracker query is printed. The test member is never an administrator.
import assert from 'node:assert/strict';
import { readFileSync,writeFileSync } from 'node:fs';
import {setTimeout as delay} from 'node:timers/promises';

const { HASH, REMOTE, WITHDRAWN, VERIFIER, PASSKEY, SALT, OTHER, IMAGE } = process.env;
const base = 'http://127.0.0.1:3100';
const tracker = 'http://127.0.0.1:8100';
const internal = 'http://127.0.0.1:8101';
const mode = process.argv[2];
const username = 'marin_lab';
const start = performance.now();

async function ready(url) {
  for (let i=0;i<150;i++) {
    const res = await fetch(url).catch(()=>null);
    if (res?.ok) return;
    if (res && i===149) console.error('HTTP readiness',res.status);
    await delay(100);
  }
  throw Error('service failed readiness check');
}
const query = (hash,passkey) => 'info_hash='+hash.replace(/../g,b=>'%'+b)+'&passkey='+passkey;
async function announce(hash,seed,uploaded=0) {
  const id = seed ? '-TR4000-123456789012' : '-TR4000-123456789013';
  const params = query(hash,seed?PASSKEY:OTHER)+'&peer_id='+id+'&port='+(seed?6881:6882)+
    '&left='+(seed?0:16384)+'&compact=1&uploaded='+uploaded+'&downloaded=0'+(uploaded?'':'&event=started');
  const body = await (await fetch(tracker+'/announce?'+params)).arrayBuffer();
  return Buffer.from(body).toString('latin1');
}
const metrics = async()=> (await fetch(internal+'/metrics')).text();
await ready(internal+'/health');
if (mode==='pending') {
  assert((await announce(HASH,true,16384)).includes('interval'));
  assert.match(await metrics(),/^trackarr_tracker_pending_accounting [1-9]\d*$/m);
  console.log('OK pending accounting before forced loss, 16384 upload bytes declared');
  process.exit(0);
}
await ready(base+'/api/auth/status');
if (mode==='restored') {
  const prior = await fetch(base+'/api/torrents',{headers:{cookie:readFileSync('/offline/old-session','utf8')}});
  assert.equal(prior.status,401,'the old session must be invalid');
  console.log('OK original session cookie rejected');
}
const challenge = await (await fetch(base+'/api/auth/challenge?username='+username)).json();
assert.equal(challenge.salt,SALT);
const login = await fetch(base+'/api/auth/login',{method:'POST',
  headers:{origin:base,'content-type':'application/json'},
  body:JSON.stringify({username,verifier:VERIFIER,challenge:challenge.challenge})});
assert.equal(login.status,200,'member login status');
const {user} = await login.json();
assert(user.username===username && !user.isAdmin && user.uploaded===4194304 && user.downloaded===1048576);
const cookie = login.headers.getSetCookie().map(s=>s.split(';')[0]).join('; ');
if (mode==='source') writeFileSync('/offline/old-session',cookie,{mode:0o600});
const request = path=>fetch(base+path,{headers:{cookie}});
assert((await (await request('/api/auth/passkey')).json()).passkey===PASSKEY);
const list = (await (await request('/api/torrents')).json()).data;
assert(list.some(t=>t.infoHash===HASH));
assert.equal(list.some(t=>t.infoHash===REMOTE),mode==='source');
assert.equal(list.some(t=>t.infoHash===WITHDRAWN),mode==='source');
const download = await request('/api/torrents/'+HASH+'/download');
assert.equal(download.status,200);
assert(Buffer.from(await download.arrayBuffer()).includes(PASSKEY));
const image = await request('/uploads/avatar-mariner.png');
assert.equal(image.status,200);
assert(Buffer.from(await image.arrayBuffer()).equals(Buffer.from(IMAGE,'base64')));
if (mode==='restored') {
  assert.equal((await request('/api/torrents/'+REMOTE+'/download')).status,404);
  assert((await announce(WITHDRAWN,true)).includes('Torrent not found or inactive'));
  assert((await announce(REMOTE,true)).includes('Torrent not found or inactive'));
  assert.match(await metrics(),/^trackarr_tracker_peers\{type="seeder"\} 0$/m);
  assert.match(await metrics(),/^trackarr_tracker_pending_accounting 0$/m);
}
assert((await announce(HASH,true)).includes('interval'));
const scrape = Buffer.from(await (await fetch(tracker+'/scrape?'+query(HASH,PASSKEY))).arrayBuffer());
assert(scrape.includes(Buffer.from(HASH,'hex')) && scrape.includes('8:completei1e'));
assert((await announce(HASH,false)).includes('interval'));
assert.match(await metrics(),/^trackarr_tracker_peers\{type="leecher"\} 1$/m);
console.log('OK',mode,'login, passkey, ratio 4, image, catalogue, download, announce, scrape in ms',Math.round(performance.now()-start));
