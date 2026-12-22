import { spawn } from 'node:child_process';
import { chmodSync, mkdirSync, statSync, writeFileSync, readFileSync, existsSync, renameSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { setTimeout as sleep } from 'node:timers/promises';
import { once } from 'node:events';
import assert from 'node:assert/strict';
import bencode from 'bencode';
import { prepareSeed } from '../../../shared/utils/release/crossSeed';
import { run } from '../../../tools/preservation/agent';

const root='/tmp/library';
mkdirSync(root);

const client = spawn('qbittorrent-nox', ['--confirm-legal-notice', '--webui-port=8080']);
let output = '';
for (const stream of [client.stdout, client.stderr]) stream.on('data', chunk => { output += chunk; });
const api = 'http://127.0.0.1:8080/api/v2/';
async function until(fn, label) {
  for (let i = 0; i < 600; i++) {
    const value = await fn();
    if (value) return value;
    await sleep(100);
  }
  throw new Error('Timeout ' + label);
}
const password = await until(() => output.match(/session:\s+(\S+)/)?.[1], 'WebUI startup');
const headers = { Referer: 'http://127.0.0.1:8080/' };
async function qb(path, body) {
  const response = await fetch(api + path, { method: body ? 'POST' : 'GET', body, headers });
  assert.equal(response.status, 200, path);
  return response;
}
const login = await qb('auth/login', new URLSearchParams({ username: 'admin', password }));
headers.Cookie = login.headers.get('set-cookie').split(';')[0];

console.log('Real client', await (await qb('app/version')).text());
process.env.QBITTORRENT_USERNAME='admin';
process.env.QBITTORRENT_PASSWORD=password;
const home='/tmp/control';
mkdirSync(home);
const data=Buffer.alloc(131077);
for (let i=0;i<data.length;i++) data[i]=(i*7)%251;
const split=31009;
const pieces=[];
for (let i=0;i<data.length;i+=16384) pieces.push(createHash('sha1').update(data.subarray(i,i+16384)).digest());
const original=bencode.encode({announce:'http://127.0.0.1:7777/announce?passkey=private',info:{
  name:'Atlas',private:1,'piece length':16384,pieces:Buffer.concat(pieces),
  files:[{path:['a.bin'],length:split},{path:['b.bin'],length:data.length-split}],
}});
const {hash,torrent}=prepareSeed(original,'rescue','');
writeFileSync(home+'/'+hash+'.torrent',torrent);
mkdirSync(root+'/Atlas');
writeFileSync(root+'/Atlas/a.bin',data.subarray(0,split));
writeFileSync(root+'/Atlas/b.bin',data.subarray(split));
const form=new FormData();
form.append('torrents',new Blob([original]),'atlas.torrent');
form.append('savepath',root);
form.append('stopped','true');
await qb('torrents/add',form);
await until(async()=> (await (await qb('torrents/info')).json()).length===1,'import');
await qb('torrents/recheck',new URLSearchParams({hashes:hash}));
await until(async()=> (await (await qb('torrents/info')).json())[0].state==='stoppedUP','full recheck');

const hours=Array.from({length:24},(_,i)=>i);
const rate=524288;
function volume(id) {
  const root='/tmp/'+id;
  mkdirSync(root);
  writeFileSync(root+'/.trackarr-volume',id);
  return {id,root,quota:data.length,rate};
}
const offers=['b','b2','c','f'].map(id=>({...volume(id),host:id==='b2'?'b':id,domain:id,hours,
  until:new Date(Date.now()+3600000).toISOString()}));
const item={hash,target:2,allowed:offers.map(o=>o.id),library:root,restoreTo:['d','e']};
const receivers=['d','e'].map(volume);
const configure=()=>writeFileSync(home+'/policy.json',JSON.stringify({offers,items:[item],receivers}));
configure();
const inventory=()=>JSON.parse(readFileSync(home+'/inventory.json'));
const one=id=>inventory().find(c=>c.volume===id);
const intact=id=>assert.deepEqual(Buffer.concat(one(id).files.map(f=>readFileSync(f.path))),data);
const check=()=>run(home,{action:'check'});
const restore=receiver=>run(home,{action:'restore',hash,receiver});
const before=performance.now();
const first=check();
await until(()=>existsSync(home+'/writer.lock'),'reservation');
await assert.rejects(check(),{code:'EEXIST'});
const result=await first;
assert.deepEqual(result.proofs.map(p=>p.volume),['b','c']);
assert(!one('b2'));
const elapsed=performance.now()-before;
assert(elapsed>=4*data.length*1000/rate-20);
assert(result.volumes.every(o=>o.used<=o.quota));
intact('b'); intact('c');
assert.equal((await (await qb('torrents/info')).json())[0].state,'stoppedUP');
console.log('OK first copies on B and C, duplicate host skipped, one writer,',data.length,'bytes each,',Math.round(elapsed),'ms at',rate,'B/s including readback');
const exit=once(client,'exit');
client.kill();
await exit;
renameSync(root,root+'-gone');
delete item.library;
offers[0].draining=true;
configure();
const start=performance.now();
await assert.rejects(run(home,{action:'release',hash,volume:'b'}),/No verified replacement/);
intact('b');
const rebalance=await check();
assert.deepEqual(rebalance.proofs.map(p=>p.volume),['c','f']);
assert(rebalance.volumes.every(o=>o.used<=o.quota));
assert(performance.now()-start>=4*data.length*1000/rate-20);
intact('f');
console.log('OK client stopped and library detached, planned replacement B -> F within quotas,',Math.round(performance.now()-start),'ms');
await run(home,{action:'release',hash,volume:'b'});
assert(!one('b'));
console.log('OK early release denied, operator release allowed after verified handover');
// Corrupt a source between two periodic checks. It must be dropped at once and
// the next destination filled from the healthy copy.
chmodSync(home+'/status/report.json',0o640);
writeFileSync(one('c').files[0].path,Buffer.alloc(split,3));
offers[3].draining=true;
configure();
const switched=await run(home,{action:'sync'});
assert.equal(one('c').status,'failed');
assert.deepEqual(switched.proofs.map(p=>p.volume),['b2']);
intact('b2');
assert.equal(statSync(home+'/status/report.json').mode&0o777,0o640);
assert.equal(statSync(home+'/inventory.json').mode&0o777,0o600);
writeFileSync(one('c').files[0].path,data.subarray(0,split));
offers[3].draining=false;
offers[1].draining=true;
configure();
assert.deepEqual((await check()).proofs.map(p=>p.volume),['c','f']);
await run(home,{action:'release',hash,volume:'b2'});
offers[1].draining=false;
configure();
console.log('OK corrupt source dropped on first read, healthy copy used, report stays group-readable');
renameSync('/tmp/b','/tmp/b-offline');
renameSync('/tmp/c','/tmp/c-offline');
offers[1].hours=[(new Date().getUTCHours()+12)%24];
configure();
const degraded=await check();
assert.equal(degraded.volumes.filter(v=>v.status==='offline').length,2);
assert.deepEqual(degraded.proofs.map(p=>p.volume),['f']);
await assert.rejects(restore('unknown'));
for (const dest of ['d','e']) {
  await restore(dest);
  intact(dest);
  await assert.rejects(restore(dest));
  console.log('OK restored',dest,data.length,'bytes from F, byte-for-byte identical including cross-file and short last piece');
}
assert(!/passkey|library|\/tmp|private/.test(readFileSync(home+'/status/report.json','utf8')));
writeFileSync(one('f').files[0].path,Buffer.alloc(split,1));
const bad=await check();
assert.equal(bad.proofs.length,0);
assert(bad.events.some(e=>e.result==='failed'));
assert(bad.events.some(e=>e.result==='unconfirmed'));
console.log('OK corruption detected, offline stores remain unknown, no false proof');
for (const id of ['b','c']) {
  renameSync('/tmp/'+id+'-offline','/tmp/'+id);
  if (one(id)) writeFileSync(one(id).files[0].path,Buffer.alloc(split,2));
}
assert((await check()).events.some(e=>e.result==='unconfirmed'));
// Test a separate authorized listing with no library and no remaining data.
const missing=prepareSeed(bencode.encode({info:{private:1,name:'Lost',length:data.length,
  'piece length':16384,pieces:Buffer.concat(pieces)}}),'rescue','');
writeFileSync(home+'/'+missing.hash+'.torrent',missing.torrent);
writeFileSync(home+'/policy.json',JSON.stringify({offers,items:[item,{...item,hash:missing.hash}],receivers}));
const lost=await check();
assert(lost.events.some(e=>e.hash===missing.hash && e.result==='unrecoverable'));
configure();
console.log('OK no surviving trusted store, unrecoverable, receiver exports never count as custody');
const witness=one('f').folder+'/keep.txt';
writeFileSync(witness,'user');
const managed=inventory().flatMap(c=>c.files);
renameSync('/tmp/e','/tmp/e-offline');
const retry=await run(home,{action:'withdraw',hash});
assert.equal(retry.pending,true);
assert(!one('d') && !one('f') && !one('c'));
renameSync('/tmp/e-offline','/tmp/e');
const withdrawn=await run(home,{action:'withdraw',hash});
assert.equal(withdrawn.pending,false);
assert(managed.every(f=>!existsSync(f.path)));
assert.equal(readFileSync(witness,'utf8'),'user');
assert.equal(readFileSync(root+'-gone/Atlas/a.bin').length,split);
await assert.rejects(restore('d'));
assert.deepEqual((await check()).proofs,[]);
console.log('OK withdrawal without replacement, user file and original intact, re-import blocked');
