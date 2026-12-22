// Runs inside a network-disabled container, next to the tracker. One clock
// serves the generator and the tracker, so no offset estimate is needed.
// Only synthetic keys arrive on stdin.
import assert from 'node:assert/strict';
import {Agent,get} from 'node:http';
import {createConnection} from 'node:net';
import {createInterface} from 'node:readline';
import {setTimeout as sleep} from 'node:timers/promises';

const lines=createInterface({input:process.stdin})[Symbol.asyncIterator]();
const {hashes,owner,reader,redisPassword,prefix}=JSON.parse((await lines.next()).value);
const encoded=hashes.map(h=>h.replace(/../g,b=>'%'+b));
const path=(hash,key,seed)=>'/announce?info_hash='+hash+'&compact=1&passkey='+key+
  (seed?'&peer_id=-TR4000-000000000001&port=6881&left=0':'&peer_id=-TR4000-000000000002&port=6882&left=1');
const peer=Buffer.from([127,0,0,1,6881>>8,6881&255]);
const routes={tcp:{host:'127.0.0.1',port:8080},relay:{socketPath:'/io/http-near'},
  tunnel:{socketPath:'/io/http-far'},far:{host:'127.0.0.1',port:8081}};

// Wall clock from the monotonic one, aligned on a Date.now() tick.
function epochOffset() {
  let best=Infinity;
  for(let i=0;i<5;i++) {
    const before=Date.now();
    while(Date.now()===before);
    best=Math.min(best,before+1-performance.now());
  }
  return best;
}

async function invalidate(far) {
  const socket=createConnection({host:'127.0.0.1',port:far?6380:6379});
  const command=(...args)=>'*'+args.length+'\r\n'+args.map(a=>'$'+Buffer.byteLength(a)+'\r\n'+a+'\r\n').join('');
  socket.write(command('AUTH',redisPassword)+command('PUBLISH',prefix+(far?'far':'near')+':tracker:invalidate','torrents'));
  let reply='';
  for await(const chunk of socket) {
    reply+=chunk;
    if(reply.split('\r\n').length>2) break;
  }
  assert.match(reply,/^\+OK\r\n:[1-9]/,'Missing tracker subscriber');
}

async function window({route,cap,rate,seconds,invalidateAt}) {
  const agent=new Agent({keepAlive:true,maxSockets:cap,maxFreeSockets:cap,timeout:5000});
  const target=routes[route];
  async function request(url,seed) {
    const sent=performance.now();
    let socket=0;
    const response=await new Promise((resolve,reject)=>{
      get({agent,...target,path:url,signal:AbortSignal.timeout(5000)},resolve)
        .once('socket',()=>{socket=performance.now();}).on('error',reject);
    });
    const chunks=[];
    for await(const chunk of response) chunks.push(chunk);
    const body=Buffer.concat(chunks);
    assert(response.statusCode===200 && body.includes('8:completei1e') && body.includes('8:intervali600e'));
    if(!seed) assert(body.includes(peer),'Incorrect peer');
    const end=performance.now();
    const stamp=response.headers['x-lab-timing'];
    assert(/^\d+( \d+){6}$/.test(stamp));
    const [arrival,ns,user,torrent,snatch,,loads]=stamp.split(' ').map(Number);
    return {sent,socket,arrival:arrival/1000,handler:ns/1e6,read:(user+torrent+snatch)/1e6,loads,end};
  }
  // Every cache is filled just before the window. The 30 s lifetime cannot
  // end inside it: only the scheduled invalidation makes lookups cold.
  await invalidate(route==='far');
  for(let i=0;i<encoded.length;i+=64) await Promise.all(encoded.slice(i,i+64).map(h=>request(path(h,owner,true),true)));
  for(let i=0;i<encoded.length;i+=64) await Promise.all(encoded.slice(i,i+64).map(h=>request(path(h,reader),false)));
  const offset=epochOffset();
  const start=performance.now()+100;
  const due=Array.from({length:seconds},(_,s)=>{
    const n=rate*(s===0?2:1);
    return Array.from({length:n},(_,i)=>s*1000+i*1000/n);
  }).flat();
  const cold=invalidateAt===null?null:sleep(start+invalidateAt*1000-performance.now()).then(()=>invalidate(route==='far'));
  const pending=[];
  for(const [i,at] of due.entries()) {
    const wait=start+at-performance.now();
    if(wait>0) await sleep(wait);
    pending.push(request(path(encoded[i%encoded.length],reader),false));
  }
  const settled=await Promise.allSettled(pending);
  await cold;
  agent.destroy();
  const failed=settled.filter(r=>r.status==='rejected').length;
  // Columns in ms: lag, wait for a connection, path to the handler, handler,
  // lookups inside the handler, path back, total, then the loader mask.
  const rows=settled.flatMap((r,i)=>{
    if(r.status==='rejected') return [];
    const v=r.value;
    const arrival=v.arrival-offset;
    return [[v.sent-start-due[i],v.socket-v.sent,arrival-v.socket,v.handler,v.read,
      v.end-arrival-v.handler,v.end-v.sent,v.loads].map(n=>Number(n.toFixed(4)))];
  });
  return {failed,rows};
}

console.log('READY');
for await(const line of lines) console.log(JSON.stringify(await window(JSON.parse(line))));
