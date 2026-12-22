// Bundled locally for the SSH run. Only synthetic downloader keys arrive on stdin.
import assert from 'node:assert/strict';
import { get, type IncomingMessage } from 'node:http';
import { createInterface } from 'node:readline';
import { setTimeout as sleep } from 'node:timers/promises';
import bencode from 'bencode';
import { sample } from './metrics';
import { arrivals, rates, swarms, type Timing, type Samples } from './workload';

type Target={name:Samples['name']; socket:string; reader:string};
const peer=Buffer.from([127,0,0,1,6881>>8,6881&255]);

async function prepare({name,socket,reader}:Target,timing:Timing) {
  assert.match(socket,/^\/tmp\/trackarr-[a-f0-9]{32}-[abc]\.sock$/);
  const paths=Array.from({length:swarms},(_,i)=>{
    const hash=sample(name,100+i).hash.replace(/../g,b=>'%'+b);
    return '/announce?info_hash='+hash+'&compact=1&passkey='+reader+
      '&peer_id=-TR4000-000000000002&port=6882&left=1';
  });
  async function request(path:string) {
    const response=await new Promise<IncomingMessage>((resolve,reject)=>{
      get({socketPath:socket,path,signal:AbortSignal.timeout(3000)},resolve).on('error',reject);
    });
    const chunks:Buffer[]=[];
    for await(const chunk of response) chunks.push(Buffer.from(chunk));
    const data=Buffer.concat(chunks);
    const message=bencode.decode(data);
    assert(response.statusCode===200 && message.complete===1 && message.interval===600);
    assert(message.incomplete===1 && peer.equals(message.peers));
    const stamp=response.headers['x-lab-timing'];
    assert(typeof stamp==='string' && /^\d+ \d+$/.test(stamp));
    const [arrival,duration]=stamp.split(' ').map(Number);
    return {bytes:data.length,arrival:arrival!,duration:duration!};
  }
  await Promise.all(paths.map(request));
  const due=arrivals(rates[name],timing);
  return async (start:number)=>{
    const latency:number[]=[],lag:number[]=[],handlerUs:number[]=[],arrivalUs:number[]=[];
    let bytes=0;
    const pending:Promise<boolean>[]=[];
    for(const [i,offset] of due.entries()) {
      const expected=start+offset;
      const wait=expected-performance.now();
      if(wait>0) await sleep(wait);
      const sent=performance.now();
      lag.push(Math.max(0,sent-expected));
      pending.push(request(paths[i%swarms]!).then(result=>{
        latency[i]=performance.now()-sent;
        handlerUs[i]=result.duration/1000;
        arrivalUs[i]=result.arrival;
        bytes+=result.bytes;
        return true;
      },()=>false));
    }
    assert((await Promise.all(pending)).every(Boolean),'Invalid HTTP response on '+name);
    return {name,latency,lag,bytes,handlerUs,arrivalUs};
  };
}

async function main() {
  const lines=createInterface({input:process.stdin})[Symbol.asyncIterator]();
  const config=await lines.next();
  assert(!config.done);
  const {sites,timing}:{sites:Target[];timing:Timing}=JSON.parse(config.value);
  const drivers=await Promise.all(sites.map(site=>prepare(site,timing)));
  console.log('READY');
  const start=Number((await lines.next()).value);
  const delay=start-Date.now();
  assert(delay>0 && delay<3000,'Clock mismatch');
  const clock=performance.now()+delay;
  const samples=await Promise.all(drivers.map(run=>run(clock)));
  console.log(JSON.stringify({version:process.version,start,sites:samples}));
}

main().catch(()=>{
  // Request errors can include the private query. Never print them.
  console.error('Remote announce driver failed');
  process.exitCode=1;
  process.stdin.destroy();
});
