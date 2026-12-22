// Disposable clusters only. All announce and TLS listeners stay on loopback.
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { once } from 'node:events';
import { createHash,createHmac } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { createServer } from 'node:https';
import { setTimeout as sleep } from 'node:timers/promises';
import bencode from 'bencode';
import { eq } from 'drizzle-orm';
import { categories,settings,torrents,users } from '../../server/db/schema';
import { localCanary } from '../../server/federation/canary';
import { serve } from '../../server/federation/catalog';
import { changePolicy } from '../../server/federation/management';
import { changePeerScope,peerChoices,previewEligibility } from '../../server/federation/peerConsent';
import { loopbackControl,PeerBudget,PeerWindow } from '../../server/federation/peerSamples';
import { parsePartners,type Partner } from '../../server/federation/protocol';
import { pilotNotice } from '../../shared/utils/peerConsent';
import { checkPartner } from './manual';
import { cluster,port,secret,stop,type Name } from './v1/cluster';
import { connect } from './v1/fixture';
import { blockSize,receivePiece,samples } from './peer-transfer';
import { transfer,type LabClient } from './clients/run';

const clients=process.env.TRACKARR_LAB_CLIENTS==='1';
const neutral=process.env.TRACKARR_LAB_NEUTRAL==='1';
assert(!neutral || !clients);

const cleanup:Array<()=>Promise<void>>=[];
const key=readFileSync(process.env.LAB_KEY!);
const cert=readFileSync(process.env.NODE_EXTRA_CA_CERTS!);
const abKey=secret(),bcKey=secret();
function peer(host:string,material:string) {
  const [partner]=parsePartners(host+'@8.8.8.8@'+material);
  return {...partner!,address:'127.0.0.1'};
}
const ab=peer('b.example',abKey),ba=peer('a.example',abKey);
const bc=peer('c.example',bcKey),cb=peer('b.example',bcKey);
let leaks=false;
// Keep the end of each chunk: an address can be split between two.
const verify=()=>{ let tail=Buffer.alloc(0); return (chunk:Buffer)=>{
  const bytes=Buffer.concat([tail,chunk]);
  tail=bytes.subarray(-16);
  if (bytes.includes('198.51.100.') || bytes.includes(Buffer.from([198,51,100,11,26,225]))) leaks=true;
}; };
async function start(name:Name,index:number) {
  const db=await cluster(name);
  cleanup.push(db.close);
  const s=connect(name,db.url);
  cleanup.push(async()=>{ await s.client.end({timeout:3}); });
  await s.initialize();
  await s.site.insert(settings).values({key:'hnr_enabled',value:'true'})
    .onConflictDoUpdate({target:settings.key,set:{value:'true'}});
  const passkey=secret().slice(0,32);
  const second=secret().slice(0,32);
  await s.site.insert(users).values([{id:'owner',username:'owner',passkey},
    {id:'second',username:'second',passkey:second}]);
  await s.site.insert(torrents).values(samples.map((sample,i)=>({
    id:'local'+i,infoHash:sample.hash,torrentData:sample.bytes,uploaderId:name==='B'?'second':'owner',
    categoryId:'lab',isApproved:true,name:sample.info.name,size:sample.info.length,
  })));
  const http=await port(),internal=await port(),lab=await port(),tls=await port();
  const token=secret();
  const child=spawn('tracker/target/debug/trackarr-tracker',[],{stdio:['ignore','pipe','pipe'],env:{
    PATH:process.env.PATH,NODE_ENV:'test',DATABASE_URL:s.url,IP_HASH_SECRET:secret(),
    REDIS_URL:process.env.REDIS_URL,REDIS_PASSWORD:process.env.REDIS_PASSWORD,REDIS_KEY_PREFIX:'peers-'+name+':',
    TRACKER_INTERVAL:clients?'3':'600',TRACKER_FLUSH_INTERVAL:'1',
    TRACKER_WARMUP:'0',TRACKER_STATS_INTERVAL:'5',
    TRACKER_HTTP_PORT:String(http),TRACKER_INTERNAL_PORT:String(internal),TRACKER_LOOPBACK_ONLY:'true',
    TRACKER_LAB_PORT:String(lab),TRACKER_LAB_TOKEN:token,TRACKER_TRUST_PROXY:'1',RUST_LOG:'info',
    TRACKER_LAB_NEUTRAL_HASHES:neutral ? [samples[0]!.hash,samples[5]!.hash].join(',') : undefined,
  }});
  child.stdout.on('data',verify());
  child.stderr.on('data',verify());
  cleanup.push(()=>stop(child));
  for (let i=0;;i++) {
    if ((await fetch('http://127.0.0.1:'+internal+'/health').catch(()=>null))?.ok) break;
    assert(i<100 && child.exitCode===null,'tracker unavailable '+name);
    await sleep(200);
  }
  const denied=await fetch('http://127.0.0.1:'+lab+'/samples',{method:'POST',body:'{}'});
  assert.equal(denied.status,401);
  const state={blocked:false,calls:0,bodyBytes:0,deliveries:0,ready:0,rejected:0};
  const windows=new Map<string,PeerWindow>();
  const server=createServer({key,cert},async(req,res)=>{
    const reject=()=>{res.writeHead(403);res.end();};
    try {
      if (req.method!=='POST' || req.url!=='/api/federation/peers') return reject();
      state.calls++;
      if (state.blocked) return reject();
      let raw='';
      for await (const chunk of req) {
        raw+=chunk;
        if (Buffer.byteLength(raw)>1024) return reject();
      }
      const group:unknown=JSON.parse(raw)?.event?.scope?.group;
      const window=typeof group==='string'?windows.get(group):undefined;
      // Even an authenticated partner cannot include counters in its query.
      if (name==='A' && window && !state.rejected) {
        const event={...JSON.parse(raw).event,uploaded:blockSize*1000,downloaded:blockSize*1000,
          bonus:1000,snatches:1000,seedTime:1000};
        const proof=createHmac('sha256',ab.key).update('trackarr.peers.lab.v1\nrequest:'+JSON.stringify(event)).digest('hex');
        assert.equal(await window.receive(JSON.stringify({event,proof})),null);
        state.rejected++;
      }
      const answer=await window?.receive(raw);
      if (!answer) return reject();
      for (const hidden of [passkey,token,'owner','peer_id','passkey','uploaded','downloaded','client']) {
        assert(!raw.includes(hidden) && !answer.body.includes(hidden));
      }
      state.bodyBytes+=Buffer.byteLength(raw)+Buffer.byteLength(answer.body);
      if (answer.body.includes('"addr"')) state.deliveries++;
      res.writeHead(200,{'x-trackarr-proof':answer.proof,'cache-control':'no-store'});
      res.end(answer.body);
    } catch {reject();}
  }).listen(tls,'127.0.0.1');
  await once(server,'listening');
  cleanup.push(async()=>{server.close();await once(server,'close');});
  const client='-TR4000-'+secret().slice(0,12);
  const alternate='-TR4000-000000000000';
  const original=samples.map(item=>Buffer.from(bencode.encode({
    announce:'http://127.0.0.1:'+http+'/announce?passkey='+passkey,info:item.info,
  })));
  const files=original.map(bytes=>Buffer.from(bytes));
  async function announce(i:number,seed:boolean,event='',want=50,other=false,uploaded=0,downloaded=0) {
    assert(files[i]!.equals(original[i]!),'client file modified');
    const torrent=bencode.decode(files[i]!);
    const infoHash=createHash('sha1').update(bencode.encode(torrent.info)).digest('hex');
    assert.equal(infoHash,samples[i]!.hash);
    const encoded=infoHash.replace(/../g,byte=>'%'+byte);
    const id=other?alternate:client;
    const base=other?'http://127.0.0.1:'+http+'/announce?passkey='+second:Buffer.from(torrent.announce).toString();
    const url=base+'&info_hash='+encoded+
      '&peer_id='+id+'&port=6881&left='+(seed?0:blockSize)+'&uploaded='+uploaded+'&downloaded='+downloaded+
      '&compact=1&numwant='+want+(event?'&event='+event:'');
    const res=await fetch(url,{headers:{'x-forwarded-for':'198.51.100.'+(other?20:index)}});
    const body=Buffer.from(await res.arrayBuffer());
    assert(res.ok && body.includes('interval'),'announce failed '+name);
    const stats=bencode.decode(body);
    return {peers:Buffer.from(stats.peers),interval:Number(stats.interval),seeds:Number(stats.complete)};
  }
  const bridge=loopbackControl(lab,token);
  const control:typeof bridge=async(binding,command)=>{
    const result=await bridge(binding,command);
    if (command.action==='deliver') state.ready=performance.now();
    return result;
  };
  async function metrics() {
    const response=await fetch('http://127.0.0.1:'+internal+'/metrics');
    const text=await response.text();
    const prefix='trackarr_tracker_peer_lab_';
    return Object.fromEntries(text.split('\n').filter(line=>line.startsWith(prefix)).map(line=>{
      const [key,value]=line.slice(prefix.length).split(' ');
      return [key!,Number(value)];
    }));
  }
  function route(other=false) {
    return async (path:string,ip:string)=>{
      assert(/^\/(announce|scrape)\?/.test(path) && !path.includes('passkey'));
      const response=await fetch('http://127.0.0.1:'+http+path+'&passkey='+(other?second:passkey),
        {redirect:'error',headers:{'x-forwarded-for':ip},signal:AbortSignal.timeout(4000)});
      assert(response.ok,'local tracker unavailable');
      return Buffer.from(await response.arrayBuffer());
    };
  }
  async function crash() {
    const done=once(child,'exit');
    assert(child.kill('SIGKILL'));
    await done;
    assert.equal(child.signalCode,'SIGKILL');
    state.blocked=true;
  }
  return {...s,announce,tls,windows,state,control,metrics,route,crash,
    budget:new PeerBudget(),clientId:Buffer.from(client).toString('hex'),alternateId:Buffer.from(alternate).toString('hex')};
}
type Node=Awaited<ReturnType<typeof start>>;
async function pair(a:Node,b:Node,p:Partner,q:Partner) {
  for (const [s,peer] of [[a,p],[b,q]] as const) {
    await changePolicy(s.site,[peer],{action:'activate',id:peer.id,generation:null,exports:['lab'],destination:'lab'});
  }
  assert(await checkPartner(a.site,p,await a.current(p.id),(_,cmd)=>serve(b.site,q.id,cmd)));
  assert(await checkPartner(b.site,q,await b.current(q.id),(_,cmd)=>serve(a.site,p.id,cmd)));
  for (const [s,peer] of [[a,p],[b,q]] as const) {
    const link=await s.current(peer.id);
    assert(await changePeerScope(s.site,[peer],{action:'open',linkId:link.id,generation:link.generation,
      categoryId:'lab',confirm:true}));
  }
}
async function enroll(s:Node,p:Partner,user='owner') {
  const list=await peerChoices(s.site,[p],user,{action:'list'});
  const scope=list?.find(o=>o.partner===p.host)?.scope;
  assert(scope);
  const result=await peerChoices(s.site,[p],user,{action:'join',scope,notice:pilotNotice,confirm:true});
  return result?.find(o=>o.scope===scope)?.choice;
}
async function open(s:Node,partner:Node,p:Partner,choice:string,group:string,i:number,seed:boolean,ttl:number,other=false,realId?:string) {
  const hash=samples[i]!.hash;
  // Establish a real accepted client session before issuing the independent
  // synthetic permit. The initial local announce discloses no endpoints.
  const user=other?'second':'owner';
  if (!realId) await s.announce(i,seed,'started',0,other);
  const link=await s.current(p.id);
  const localEpoch=(await localCanary(s.site))?.epoch;
  assert(localEpoch);
  const expires=Date.now()+ttl;
  const w=await PeerWindow.open({peer:p,group,syntheticConsent:true,port:partner.tls,control:s.control,
    user,client:realId??(other?s.alternateId:s.clientId),
    authorize:async()=>{
      const grant=await previewEligibility(s.site,p,{userId:user,hash,role:seed?'seed':'leech',accepted:true},choice);
      return grant && {...grant,until:Math.min(expires,grant.until)};
    },
    canNotify:async()=>{
      const current=await s.current(p.id);
      return current.state==='active' && current.generation===link.generation && current.remoteEpoch===link.remoteEpoch &&
        (current.canaryUntil?.getTime()??0)>Date.now() && (await localCanary(s.site))?.epoch===localEpoch;
    },
  },s.budget);
  assert(w,'synthetic authorization refused '+s.name);
  s.windows.set(group,w);
  return w;
}

async function balance(s:Node) {
  const [row]=await s.client`select uploaded,downloaded,bonus_points,is_banned,
    (select count(*) from hnr_tracking where user_id='owner') as snatches,
    (select count(*) from hnr_tracking where user_id='owner' and is_hnr) as sanctions
    from users where id='owner'`;
  assert(row && !row.is_banned && Number(row.sanctions)===0);
  return {up:Number(row.uploaded),down:Number(row.downloaded),snatches:Number(row.snatches),bonus:Number(row.bonus_points)};
}

async function settle(a:Node,b:Node,up:number,down:number,snatches:number,initialBonus=0) {
  // A flush is asynchronous. Wait for the local accounting worker, never edit balances.
  for (let n=0;;n++) {
    await sleep(500);
    const [left,right]=await Promise.all([balance(a),balance(b)]);
    if (left.up===up && right.down===down && right.snatches===snatches && left.bonus>initialBonus) {
      assert.equal(left.down+right.up+left.snatches,0);
      return;
    }
    assert(n<12,'unexpected local ledger totals');
  }
}
async function complete(s:Node,i:number,bytes:number) {
  for (let repeat=0;repeat<2;repeat++) {
    await s.announce(i,true,'completed',0,false,0,bytes);
  }
  await s.announce(i,true,'stopped',0,false,0,bytes);
}

async function audit(s:Node) {
  // Read only a boolean per table. Include ordinary tables as well as federation state.
  const tables=await s.client`select tablename from pg_tables where schemaname='public'`;
  const clauses=tables.map(row=>{
    const table=String(row.tablename);
    assert.match(table,/^[a-zA-Z0-9_]+$/);
    return 'select 1 from public."'+table+'" as t where to_jsonb(t)::text like \'%198.51.100.%\'';
  });
  const result=await s.client.unsafe('select exists('+clauses.join(' union all ')+') as leaked');
  assert.equal(result[0]!.leaked,false);
}
function auditRedis() {
  const args=['exec','-e','REDISCLI_AUTH',process.env.LAB_REDIS_CONTAINER!,'redis-cli','-e','--raw'];
  const env={PATH:process.env.PATH,REDISCLI_AUTH:process.env.REDIS_PASSWORD};
  const query=(...op:string[])=>execFileSync('docker',[...args,...op],{env});
  const names=query('--scan').toString().trim().split('\n').filter(Boolean);
  assert(names.length>0,'Expected local swarm statistics');
  assert(!names.some(name=>name.endsWith('tracker:abuse_events')),'Unexpected abuse report for a valid transfer');
  for (const name of names) {
    verify(Buffer.from(name));
    verify(query('DUMP',name));
    if (query('TYPE',name).toString().trim()==='hash') verify(query('HGETALL',name));
  }
  console.log('Redis values inspected',names.length);
}

async function clientRun(a:Node,b:Node,c:Node,aChoice:string,bChoice:string,cChoice:string) {
  const other=await enroll(b,bc,'second');
  assert(other);
  const sessions:PeerWindow[]=[];
  function client(s:Node,partner:Node,p:Partner,choice:string,group:string,i:number,seed:boolean,
    ip:number,software:LabClient['software'],second=false):LabClient {
    return {ip,software,forward:s.route(second),onDiscovery:async()=>{
      const snapshot=await s.metrics();
      const last=snapshot.latest_sample_timestamp_seconds!;
      assert(snapshot.remote_samples!>=1 && last*1000>Date.now()-31_000 && last*1000<=Date.now());
      const query=samples[i]!.hash.replace(/../g,byte=>'%'+byte);
      const reply=await s.route(second)('/scrape?info_hash='+query,'198.51.100.'+ip);
      const rows=Object.values(bencode.decode(reply).files);
      assert.deepEqual(rows,[{complete:0,downloaded:0,incomplete:1}]);
      console.log(s.name,'scrape local 0/1, remote samples',snapshot.remote_samples,'last',new Date(last*1000).toISOString());
    },permit:async id=>{
      const w=await open(s,partner,p,choice,group,i,seed,30_000,second,id);
      sessions.push(w);
      w.watch();
    }};
  }
  const first=secret().slice(0,32),second=secret().slice(0,32);
  try {
    await transfer('A-B',0,client(a,b,ab,aChoice,first,0,true,11,'transmission'),
      client(b,a,ba,bChoice,first,0,false,12,'aria2'));
    await a.crash();
    console.log('A tracker killed, federation endpoint unavailable');
    await transfer('B-C',1,client(b,c,bc,other,second,1,true,12,'aria2',true),
      client(c,b,cb,cChoice,second,1,false,13,'transmission'));
    const calls=a.state.calls+b.state.calls+c.state.calls;
    await transfer('B-local',2,{ip:14,software:'transmission',forward:b.route(true)},
      {ip:12,software:'aria2',forward:b.route()});
    assert.equal(a.state.calls+b.state.calls+c.state.calls,calls);
    for (const node of [a,b,c]) {
      assert.equal(node.state.deliveries,node===c?0:1);
      console.log(node.name,'sample requests, deliveries, JSON body bytes',node.state.calls,node.state.deliveries,node.state.bodyBytes);
    }
    assert(!leaks);
  } finally {await Promise.allSettled(sessions.map(s=>s.close(false)));}
}

// An accepted announce alone must never suffice to arm a window. Change
// policy between that announce and the worker's independent authorization.
async function blockedWindows(a:Node,b:Node) {
  const idx=3;
  const row=eq(torrents.id,'local'+idx);
  const account=eq(users.id,'second');
  await a.announce(idx,true,'started',0,true);
  const denied=async(choice:string)=>{
    const calls=b.state.calls;
    await assert.rejects(open(a,b,ab,choice,secret().slice(0,32),idx,true,30_000,true,a.alternateId),
      /synthetic authorization refused/);
    assert.equal(b.state.calls,calls);
  };
  await denied('00000000-0000-4000-8000-000000000000');
  const choice=await enroll(a,ab,'second');
  assert(choice);
  const allowed=()=>previewEligibility(a.site,ab,{userId:'second',hash:samples[idx]!.hash,role:'seed',accepted:true},choice);
  assert(await allowed());
  await a.site.update(torrents).set({isApproved:false}).where(row);
  await denied(choice);
  await a.site.insert(categories).values({id:'outside',name:'Outside',slug:'outside'});
  await a.site.update(torrents).set({isApproved:true,categoryId:'outside'}).where(row);
  await denied(choice);
  await a.site.update(torrents).set({categoryId:'lab'}).where(row);
  assert(await allowed());
  await a.announce(idx,true,'stopped',0,true);
  await a.site.update(users).set({isBanned:true}).where(account);
  await denied(choice);
  await a.site.update(users).set({isBanned:false}).where(account);
  await denied(choice);
  console.log('OK no consent, pending moderation, excluded category, suspension and stale consent after reinstatement');
}

async function exercise() {
  const a=await start('A',11),b=await start('B',12),c=await start('C',13);
  await pair(a,b,ab,ba);
  let aChoice=await enroll(a,ab);
  const bChoice=await enroll(b,ba);
  assert(aChoice && bChoice);
  await pair(b,c,bc,cb);
  const cChoice=await enroll(c,cb);
  assert(cChoice);
  assert.equal(await enroll(b,bc),undefined);
  await blockedWindows(a,b);
  if (clients) return clientRun(a,b,c,aChoice,bChoice,cChoice);
  const expected=Buffer.from([198,51,100,11,26,225]);
  const prepare=async(i:number,ttl=30_000)=>{
    const group=secret().slice(0,32);
    const source=await open(a,b,ab,aChoice!,group,i,true,ttl);
    const sink=await open(b,a,ba,bChoice,group,i,false,ttl);
    await a.announce(i,true);
    return {source,sink};
  };
  const first=await prepare(0);
  await first.sink.tick();
  assert.equal(a.state.calls,0);
  // Flush any legitimate seed time from setting up the source. It can take
  // over one second to arm B when its database is across an SSH tunnel.
  await sleep(1600);
  const initial=await Promise.all([balance(a),balance(b)]);
  assert(initial.every(row=>row.up+row.down+row.snatches===0));
  const startTime=performance.now();
  const miss=await b.announce(0,false);
  assert.equal(miss.peers.length,0);
  assert.equal(miss.interval,5);
  assert.equal(a.state.calls,0);
  first.sink.watch();
  for (let i=0;!b.state.ready && i<100;i++) await sleep(50);
  assert(b.state.ready>startTime,'background delivery timed out');
  const ready=Math.round(b.state.ready-startTime);
  assert.equal(a.state.deliveries,1);
  await sleep(Math.max(0,miss.interval*1000-(performance.now()-startTime)));
  const hit=await b.announce(0,false);
  assert(hit.peers.equals(expected) && hit.seeds===0 && hit.interval===600);
  await first.sink.tick();
  assert.equal(a.state.calls,1);
  assert.equal(c.state.calls,0);
  console.log('Cold pull ready in ms',ready,'renewal in ms',Math.round(performance.now()-startTime),'local seeds',hit.seeds);
  assert.equal(a.state.rejected,1);
  const untouched=await Promise.all([balance(a),balance(b)]);
  assert.deepEqual(untouched,initial);
  const remoteBytes=await receivePiece(0,hit.peers,a.clientId,b.clientId);
  await a.announce(0,true,'stopped',0,false,remoteBytes);
  await first.source.tick();
  assert.equal((await b.announce(0,false)).peers.length,0);
  await complete(b,0,remoteBytes);
  const firstCharge=neutral ? 0 : remoteBytes;
  await settle(a,b,0,firstCharge,1,initial[0].bonus);
  const observed=await a.metrics();
  assert.equal(observed.uncredited_sessions_total,1);
  assert.equal(observed.uncredited_claim_bytes_total,remoteBytes);
  assert.equal(observed.mixed_sessions_total,0);
  console.log('OK signed 1000x counters rejected, verified TCP piece, local seed bonus, duplicate completion and stop');
  console.log('Remote only',{neutral,verified:remoteBytes,creditedA:0,chargedB:firstCharge,snatchesB:1});
  console.log('OK stop and direct revocation, no transit to C');

  const idle=await prepare(4);
  const calls=a.state.calls;
  await b.announce(4,false,'',0);
  await idle.sink.tick();
  await b.announce(4,true,'started',0,true);
  const local=await b.announce(4,false);
  assert(local.peers.length===6 && local.seeds===1 && local.interval===600);
  await idle.sink.tick();
  assert.equal(a.state.calls,calls);
  await idle.source.close();
  await idle.sink.close();
  console.log('OK idle, zero demand, locally served and repeated requests');

  const consent=await prepare(1);
  await b.announce(1,false);
  await consent.sink.tick();
  assert((await b.announce(1,false)).peers.equals(expected));
  await peerChoices(a.site,[],'owner',{action:'leave',choice:aChoice});
  await consent.source.tick();
  assert.equal((await b.announce(1,false)).peers.length,0);
  aChoice=await enroll(a,ab);
  assert(aChoice);
  assert.equal((await b.announce(1,false)).peers.length,0);
  console.log('OK source withdrawal, fresh choice does not reopen old window');

  const offline=await prepare(2,7000);
  await b.announce(2,false);
  await offline.sink.tick();
  assert((await b.announce(2,false)).peers.equals(expected));
  b.state.blocked=true;
  await a.announce(2,true,'stopped');
  await offline.source.tick();
  assert((await b.announce(2,false)).peers.equals(expected));
  await sleep(7100);
  assert.equal((await b.announce(2,false)).peers.length,0);
  b.state.blocked=false;
  console.log('OK blocked revocation expires offline without refresh');

  const transit=await prepare(5);
  await b.announce(5,false);
  await transit.sink.tick();
  assert((await b.announce(5,false)).peers.equals(expected));
  const otherChoice=await enroll(b,bc,'second');
  assert(otherChoice);
  const group=secret().slice(0,32);
  const middle=await open(b,c,bc,otherChoice,group,5,false,30_000,true);
  const third=await open(c,b,cb,cChoice,group,5,false,30_000);
  await b.announce(5,false,'',0,true);
  await assert.rejects(b.control(middle.binding,{action:'sample'}));
  const incoming=b.state.calls;
  assert.equal((await c.announce(5,false)).interval,5);
  await third.tick();
  assert.equal(b.state.calls,incoming+1);
  assert.equal(b.state.deliveries,0);
  assert.equal((await c.announce(5,false)).peers.length,0);
  const mixed=await b.announce(5,false);
  assert(mixed.peers.includes(expected));
  // A second local account announces as a leecher. Only B receives bytes.
  await a.announce(5,false,'started',0,true);
  const mixedBytes=await receivePiece(5,mixed.peers,a.clientId,b.clientId);
  await a.announce(5,true,'stopped',0,false,mixedBytes);
  await complete(b,5,mixedBytes);
  const mixedCredit=neutral ? 0 : mixedBytes;
  await settle(a,b,mixedCredit,firstCharge+mixedCredit,2);
  const totals=await a.metrics();
  assert.equal(totals.uncredited_sessions_total,1);
  assert.equal(totals.uncredited_claim_bytes_total,remoteBytes);
  assert.equal(totals.mixed_sessions_total,1);
  assert.equal((await b.metrics()).uncredited_sessions_total,0);
  assert.equal((await a.client`select uploaded,downloaded from users where id='second'`)[0]!.downloaded.toString(),'0');
  console.log('Mixed',{neutral,verified:mixedBytes,creditedA:mixedCredit,chargedB:mixedCredit,localBytesReceived:0});
  console.log('Observation before canary',totals);
  await middle.close();
  await transit.sink.close();
  await transit.source.close();
  console.log('OK C actively requested the same hash over B/C, zero relayed endpoints');

  const alarm=await prepare(3);
  await b.announce(3,false);
  await alarm.sink.tick();
  assert((await b.announce(3,false)).peers.equals(expected));
  await a.site.delete(settings).where(eq(settings.key,'warrant_canary'));
  assert.equal(await checkPartner(b.site,ba,await b.current(ba.id),(_,cmd)=>serve(a.site,ab.id,cmd)),false);
  await alarm.sink.tick();
  await alarm.source.tick();
  assert.equal((await b.announce(3,false)).peers.length,0);
  assert.equal((await b.current(ba.id)).state,'quarantined');
  assert.equal((await b.current(bc.id)).state,'active');
  assert.equal(c.state.calls,0);
  console.log('OK canary isolates A, B/C still active');
  // Recheck after the asynchronous ledger has had time to flush zero-delta cases.
  await sleep(1600);
  await settle(a,b,mixedCredit,firstCharge+mixedCredit,2,initial[0].bonus);
  for (const site of [a,b,c]) await audit(site);
  auditRedis();
  assert(!leaks);
  console.log('OK no synthetic addresses detected in tables, Redis dumps or tracker logs, snapshots disabled');
}

try {await exercise();} finally {
  let failed=false;
  for (const end of cleanup.reverse()) {
    try { await end(); } catch { failed=true; }
  }
  assert(!failed,'Check lab resource cleanup');
}
