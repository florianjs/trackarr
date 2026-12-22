import assert from 'node:assert/strict';
import { execFileSync, type ChildProcess } from 'node:child_process';
import { createHash } from 'node:crypto';
import { setTimeout as sleep } from 'node:timers/promises';
import bencode from 'bencode';
import type { Name, Site } from './services';

export const sha256 = (bytes:Uint8Array | string) => createHash('sha256').update(bytes).digest('hex');
export const names = ['a','b','c'] as const;

// Expected inputs are independent of database ordering, application code,
// random credentials, TLS certificates and ephemeral ports.
export function sample(site:Name, wave:number) {
  const name = 'partition-'+site+'-'+wave+'.bin';
  const content = Buffer.from('Trackarr fixture '+name);
  const info = {name,length:content.length,private:1,'piece length':16384,
    pieces:createHash('sha1').update(content).digest()};
  const hash = createHash('sha1').update(bencode.encode(info)).digest('hex');
  const bytes = Buffer.from(bencode.encode({info}));
  return {hash,info,bytes};
}
export function corpus(waves:number) {
  return names.flatMap(site=>Array.from({length:waves},(_,wave)=>{
    const {hash,bytes} = sample(site,wave);
    return {site,wave,hash,sha256:sha256(bytes),size:bytes.length};
  }));
}

export function summary(values:number[]) {
  assert(values.length && values.every(n=>Number.isFinite(n) && n>=0));
  const sorted = [...values].sort((a,b)=>a-b);
  const rank = (p:number) => Number(sorted[Math.ceil(sorted.length*p/100)-1]!.toFixed(3));
  return {n:sorted.length,p50:rank(50),p95:rank(95),p99:rank(99),max:rank(100)};
}

export const operations = ['announce','web','sql'] as const;
export type Readings = Record<typeof operations[number],number[]>;
export const cadence = {intervalMs:40,samples:200,webEvery:5};

export async function measure(a:Site, port:number, announce:string) {
  const {hash,info} = sample('a',0);
  const personal = announce+'?passkey='+a.passkey;
  const expected = Buffer.from(bencode.encode({announce:personal,info}));
  const request = personal+'&info_hash='+hash.replace(/../g,b=>'%'+b)+
    '&peer_id=-TR4000-123456789012&port=6881&left=0&compact=1';
  const download = 'https://127.0.0.1:'+port+'/api/torrents/'+hash+'/download';
  const readings:Readings = {announce:[],web:[],sql:[]};
  const lag:number[] = [];
  async function timed(kind:keyof Readings, work:()=>Promise<void>) {
    const start = performance.now();
    await work();
    readings[kind].push(performance.now()-start);
  }
  const start = performance.now();
  // Fixed arrivals rather than a loop whose offered load falls when slow.
  await Promise.all(Array.from({length:cadence.samples},async (_,i)=>{
    const due = start+i*cadence.intervalMs;
    await sleep(Math.max(0,due-performance.now()));
    lag.push(Math.max(0,performance.now()-due));
    await Promise.all([
      timed('announce',async ()=>{
        const response = await fetch(request,{signal:AbortSignal.timeout(3000)});
        const result = bencode.decode(Buffer.from(await response.arrayBuffer()));
        assert(response.ok && result.interval>0 && result.complete===1 && result.peers.length===0,
          'Invalid response to local announce');
      }),
      timed('sql',async ()=>{
        const [row] = await a.sql`select is_active, is_approved from torrents where info_hash=${hash}`;
        assert(row?.is_active && row.is_approved);
      }),
      i%cadence.webEvery===0 && timed('web',async ()=>{
        const response = await fetch(download,{headers:{authorization:'Bearer '+a.apiKey},signal:AbortSignal.timeout(3000)});
        assert(response.ok && expected.equals(Buffer.from(await response.arrayBuffer())),'Wrong personalized file');
      }),
    ]);
  }));
  return {readings,lag:summary(lag),durationMs:Math.round(performance.now()-start)};
}

export async function snapshot(a:Site,children:ChildProcess[],split=false) {
  const [catalogue] = await a.sql`select count(*)::int as listings,
    sum(octet_length(torrent_data))::int as bytes,pg_total_relation_size('torrents')::int as storage from torrents`;
  const rss = children.map(child=>{
    assert(child.pid && child.exitCode===null);
    const kb = Number(execFileSync('ps',['-o','rss=','-p',String(child.pid)],{encoding:'utf8'}).trim());
    assert(Number.isFinite(kb) && kb>0);
    return kb;
  });
  return {catalogue,rssKiB:split
    ? {sshA:rss[0],webA:rss[1],sshB:rss[2],webB:rss[3],sshC:rss[4],webC:rss[5]}
    : children.length===6
    ? {trackerA:rss[0],webA:rss[1],trackerB:rss[2],webB:rss[3],trackerC:rss[4],webC:rss[5]}
    : {tracker:rss[0],webA:rss[1],webB:rss[2],webC:rss[3]}};
}
