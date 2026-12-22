import assert from 'node:assert/strict';
import { execFileSync,spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { createInterface } from 'node:readline';
import { setTimeout as sleep } from 'node:timers/promises';
import bencode from 'bencode';
import { samples } from '../peer-transfer';

export type LabClient={
  ip:number;
  software:'aria2'|'transmission';
  forward:(path:string,ip:string)=>Promise<Buffer>;
  permit?:(clientId:string)=>Promise<void>;
  onDiscovery?:()=>Promise<void>;
};
type Message={id:number;address:string;path:string};
const docker=(...args:string[])=>execFileSync('docker',args,{timeout:15000,stdio:['ignore','pipe','pipe']});
const gateway=readFileSync('tests/federation/clients/gateway.mjs','utf8');
const range='198.51.100.';
function raw(path:string,key:string) {
  const part=path.split('?')[1]!.split('&').find(k=>k.startsWith(key+'='))?.slice(key.length+1);
  assert(part,'missing tracker parameter');
  return Buffer.from(part.replace(/\+/g,' ').replace(/%([a-f0-9]{2})/gi,(_,hex:string)=>String.fromCharCode(parseInt(hex,16))),'latin1');
}
const options={
  aria2:['aria2c','--no-conf','--enable-dht=false','--enable-dht6=false','--enable-peer-exchange=false',
    '--bt-enable-lpd=false','--listen-port=6881','--seed-time=3','--check-integrity=true','--bt-tracker-interval=3',
    '--file-allocation=none','--dir=/tmp','/tmp/input.torrent'],
  transmission:['transmission-cli','-M','-et','-g','/tmp/config','-p','6881','-w','/tmp','/tmp/input.torrent'],
};

export async function transfer(label:string,index:number,source:LabClient,sink:LabClient) {
  const item=samples[index]!;
  const metadata=Buffer.from(bencode.encode({announce:'http://198.51.100.5:8080/announce',info:item.info}));
  const network='trackarr-peers-'+randomBytes(6).toString('hex');
  const containers:string[]=[];
  docker('network','create','--internal','--subnet','198.51.100.0/24',network);
  const common=['--rm','--pull=never','--network',network,'--read-only','--cap-drop=ALL',
    '--security-opt=no-new-privileges','--memory=128m','--pids-limit=64','--cpus=0.5'];
  const relay=spawn('docker',['run',...common,'-i','--name',network+'-relay','--ip',range+'5',
    '--user','node','node:24-alpine','node','--input-type=module','-e',gateway],{stdio:['pipe','pipe','inherit']});
  let ready=false,error:unknown;
  const counts=[0,0],authorized=new Set<number>();
  let receivedAt=0,startedAt=0,bodyBytes=0,queryBytes=0;
  async function handle({id,address,path}:Message) {
    const n=address===range+source.ip?0:1;
    const client=n===0?source:sink;
    assert.equal(address,range+client.ip);
    assert.equal(raw(path,'info_hash').toString('hex'),item.hash);
    const body=await client.forward(path,address);
    queryBytes+=Buffer.byteLength(path);
    bodyBytes+=body.length;
    const decoded=bencode.decode(body);
    assert(!decoded['failure reason'],'tracker request refused');
    if (path.startsWith('/announce?') && !path.includes('event=stopped')) {
      counts[n]!++;
      const peers=Buffer.from(decoded.peers);
      if (!authorized.has(n) && client.permit) {
        authorized.add(n);
        await client.permit(raw(path,'peer_id').toString('hex'));
      }
      if (n===1 && peers.length && !receivedAt) {
        assert(peers.equals(Buffer.from([198,51,100,source.ip,26,225])),'unexpected endpoint');
        receivedAt=performance.now();
        assert.equal(Number(decoded.complete),client.permit?0:1);
        await client.onDiscovery?.();
      }
      if (counts[n]!<=3) console.log(label,client.software,n?'receiver':'source',counts[n],Number(decoded.interval),peers.length/6);
    }
    relay.stdin.write(JSON.stringify({id,body:body.toString('base64')})+'\n');
  }
  const pending=new Set<Promise<void>>();
  relay.stdin.on('error',()=>{}); // The gateway can close first.
  createInterface({input:relay.stdout}).on('line',line=>{
    if (line==='ready') ready=true;
    else {
      const task=handle(JSON.parse(line)).catch(e=>{error=e;}).finally(()=>pending.delete(task));
      pending.add(task);
    }
  });
  async function wait(condition:()=>boolean,ms:number,phase:string) {
    const deadline=performance.now()+ms;
    while (!condition()) {
      if (error) throw error;
      assert(relay.exitCode===null && performance.now()<deadline,'timeout during '+phase+' '+label+' '+counts.join('/'));
      await sleep(100);
    }
  }
  function launch(client:LabClient,seed:boolean) {
    const name=network+'-'+client.ip;
    docker('run',...common,'-d','--name',name,'--ip',range+client.ip,'--tmpfs','/tmp:rw,noexec,size=16m,mode=1777',
      'trackarr-client-lab:v2','sleep','90');
    containers.push(name);
    const put=(file:string,bytes:Buffer)=>execFileSync('docker',['exec','-i',name,'sh','-c','cat > "$1"','lab',file],{input:bytes});
    put('input.torrent',metadata);
    if (seed) put(item.info.name,item.payload);
    if (client.software==='transmission') {
      docker('exec',name,'mkdir','config');
      put('config/settings.json',Buffer.from(JSON.stringify({'dht-enabled':false,'pex-enabled':false,
        'lpd-enabled':false,'port-forwarding-enabled':false,'utp-enabled':false,'blocklist-enabled':false})));
    }
    const proc=spawn('docker',['exec',name,...options[client.software]],{stdio:'ignore'});
    proc.on('exit',code=>{if(code && !receivedAt) error=new Error(client.software+' exited '+code);});
    return name;
  }
  try {
    await wait(()=>ready,8000,'gateway');
    launch(source,true);
    await wait(()=>counts[0]!>=(source.permit?2:1),22000,'seed');
    startedAt=performance.now();
    const dest=launch(sink,false);
    await wait(()=>!!receivedAt,23000,'lookup');
    await wait(()=>{
      try {return docker('exec',dest,'cat',item.info.name).equals(item.payload);} catch {return false;}
    },18000,'piece');
    assert(docker('exec',dest,'cat','input.torrent').equals(metadata));
    if (error) throw error;
    console.log('Verified',label,JSON.stringify({bytes:item.payload.length,source:source.software,sink:sink.software,
      discoveryMs:Math.round(receivedAt-startedAt),totalMs:Math.round(performance.now()-startedAt),
      announces:counts,queryBytes,bodyBytes}));
  } finally {
    await Promise.all(pending);
    relay.stdin.end();
    for (const name of [...containers,network+'-relay']) {
      try {docker('rm','-f',name);} catch { /* --rm may have already removed the container */ }
    }
    docker('network','rm',network);
  }
}
