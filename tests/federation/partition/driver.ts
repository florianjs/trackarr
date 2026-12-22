// Separate process so encoding recovery batches cannot stall the load generator.
import assert from 'node:assert/strict';
import { createInterface } from 'node:readline';
import { setTimeout as sleep } from 'node:timers/promises';
import bencode from 'bencode';
import { sample } from './metrics';
import { arrivals, rates, swarms, type Endpoint, type Timing } from './workload';

const lines=createInterface({input:process.stdin})[Symbol.asyncIterator]();
const config=await lines.next();
assert(!config.done);
const {sites,timing,trace}:{sites:Endpoint[];timing:Timing;trace?:boolean}=JSON.parse(config.value);
const peer=Buffer.from([127,0,0,1,6881>>8,6881&255]);

async function prepare({name,announce,owner,reader}:Endpoint) {
  assert.match(announce,/^http:\/\/127\.0\.0\.1:\d+\/announce$/);
  const calls=Array.from({length:swarms},(_,i)=>{
    const hash=sample(name,100+i).hash.replace(/../g,b=>'%'+b);
    const url=announce+'?info_hash='+hash+'&compact=1&passkey=';
    return {seed:url+owner+'&peer_id=-TR4000-000000000001&port=6881&left=0',
      read:url+reader+'&peer_id=-TR4000-000000000002&port=6882&left=1'};
  });
  const headersMs:number[]=[],arrivalUs:number[]=[],handlerUs:number[]=[],reads:number[][]=[];
  const request=async (url:string,seed=false,index=-1,sent=0)=>{
    const response=await fetch(url,{signal:AbortSignal.timeout(3000),redirect:'error'});
    if(trace && index>=0) {
      headersMs[index]=performance.now()-sent;
      const stamp=response.headers.get('x-lab-timing');
      assert(stamp && /^\d+( \d+){6}$/.test(stamp));
      const [arrival,duration,...fields]=stamp.split(' ').map(Number);
      arrivalUs[index]=arrival!;
      handlerUs[index]=duration!/1000;
      reads[index]=fields;
    }
    const bytes=Buffer.from(await response.arrayBuffer());
    const message=bencode.decode(bytes);
    assert(response.ok && message.complete===1 && message.interval===600);
    if (!seed) assert(message.incomplete===1 && peer.equals(message.peers),'Incorrect local peer');
    return bytes.length;
  };
  for (const {seed,read} of calls) {
    await request(seed,true);
    await request(read);
  }
  const due=arrivals(rates[name],timing);
  return async (start:number)=>{
    const lag:number[]=[],latency:number[]=[];
    let bytes=0;
    const pending:Promise<boolean>[]=[];
    for (let i=0;i<due.length;i++) {
      const expected=start+due[i]!;
      const wait=expected-performance.now();
      if(wait>0) await sleep(wait);
      const sent=performance.now();
      lag.push(Math.max(0,sent-expected));
      pending.push(request(calls[i%swarms]!.read,false,i,sent).then(length=>{
        latency[i]=performance.now()-sent;
        bytes+=length;
        return true;
      },()=>false));
    }
    assert((await Promise.all(pending)).every(Boolean),'HTTP request failed on '+name);
    return {name,lag,latency,bytes,...(trace?{headersMs,arrivalUs,handlerUs,reads}:{})};
  };
}

const drivers=await Promise.all(sites.map(prepare));
if(trace) console.log('READY');
const start=trace?Number((await lines.next()).value):Date.now();
const delay=trace?start-Date.now():0;
if(trace) assert(delay>0 && delay<=1000);
const clock=performance.now()+delay;
const pending=drivers.map(run=>run(clock));
if(!trace) console.log(start);
const readings=await Promise.all(pending);
console.log(JSON.stringify({start,end:Date.now(),sites:readings}));
