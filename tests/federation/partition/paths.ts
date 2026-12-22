// Same tracker, same load, same clock: only the path changes. See README.md.
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { once } from 'node:events';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { createInterface } from 'node:readline';
import { setTimeout as sleep } from 'node:timers/promises';
import { categories, torrents, users } from '../../../server/db/schema';
import { port, secret } from '../v1/cluster';
import { sample, sha256, summary } from './metrics';
import { databaseFor } from './services';
import { nodeImage } from './split';

type Route='tcp'|'relay'|'tunnel'|'far';
type Condition={key:string;route:Route;cap:number;rate:number;invalidateAt:number|null};
const plans:Record<string,{swarms:number;seconds:number;control:string;conditions:Condition[]}>={
  // Queueing in the generator against queueing on the route.
  caps:{swarms:32,seconds:8,control:'tunnel-96',conditions:[
    {key:'tunnel-96',route:'tunnel',cap:96,rate:500,invalidateAt:null},
    {key:'tunnel-32',route:'tunnel',cap:32,rate:500,invalidateAt:null},
    {key:'tunnel-256',route:'tunnel',cap:256,rate:500,invalidateAt:null}]},
  routes:{swarms:32,seconds:8,control:'tcp',conditions:[
    {key:'tcp',route:'tcp',cap:96,rate:500,invalidateAt:null},
    {key:'relay',route:'relay',cap:96,rate:500,invalidateAt:null},
    {key:'tunnel',route:'tunnel',cap:96,rate:500,invalidateAt:null}]},
  // Every torrent expires at once, with the databases beside or 25 ms away.
  reads:{swarms:32,seconds:8,control:'near-warm',conditions:[
    {key:'near-warm',route:'tcp',cap:96,rate:500,invalidateAt:null},
    {key:'near-cold',route:'tcp',cap:96,rate:500,invalidateAt:3},
    {key:'far-warm',route:'far',cap:96,rate:500,invalidateAt:null},
    {key:'far-cold',route:'far',cap:96,rate:500,invalidateAt:3}]},
  population:{swarms:2000,seconds:8,control:'near-warm',conditions:[
    {key:'near-warm',route:'tcp',cap:96,rate:500,invalidateAt:null},
    {key:'near-cold',route:'tcp',cap:96,rate:500,invalidateAt:3},
    {key:'far-cold',route:'far',cap:96,rate:500,invalidateAt:3}]},
};

const [,,host='',name='',rounds='2']=process.argv;
const plan=plans[name];
assert(/^[a-zA-Z0-9][a-zA-Z0-9._-]*$/.test(host) && plan && /^[1-4]$/.test(rounds),'Usage: --paths host plan [rounds]');
const root='e2e-results/federation/http-paths';
mkdirSync(root,{recursive:true});
const out=mkdtempSync(root+'/'+name+'-');

const {sql,db}=databaseFor('a');
const owner=secret().slice(0,32),reader=randomBytes(16).toString('hex');
await db.insert(categories).values({id:'local',name:'Local',slug:'local'});
await db.insert(users).values([{id:'owner',username:'owner',passkey:owner},{id:'reader',username:'reader',passkey:reader}]);
const corpus=Array.from({length:plan.swarms},(_,i)=>sample('a',100+i));
for(let i=0;i<corpus.length;i+=500) {
  await db.insert(torrents).values(corpus.slice(i,i+500).map(({hash,info,bytes})=>({id:info.name,name:info.name,
    uploaderId:'owner',size:info.length,infoHash:hash,torrentData:bytes,isApproved:true,categoryId:'local'})));
}
const dump=execFileSync('docker',['exec',process.env.LAB_POSTGRES_CONTAINER!,'pg_dump','-U','postgres','lab_a'],{maxBuffer:2**28});
const binary=readFileSync('e2e-results/federation/http-split/build/target/x86_64-unknown-linux-musl/release/trackarr-tracker');

const id=randomBytes(16).toString('hex');
const dir='/tmp/trackarr-paths-'+id;
const quote=(s:string)=>"'"+s.replaceAll("'","'\\''")+"'";
const source=(file:string)=>readFileSync('tests/federation/partition/'+file,'utf8');
const ssh=['-T','-o','BatchMode=yes','-o','ForwardAgent=no','-o','ExitOnForwardFailure=yes','-o','ControlPath=none',
  '-o','ConnectTimeout=10','-o','ServerAliveInterval=10','-o','ServerAliveCountMax=3'];
execFileSync('ssh',[...ssh,host,'umask 077; mkdir '+dir+' '+dir+'/io'],{stdio:['ignore','ignore','inherit']});
const loop=await port();
const local=(url:string)=>'127.0.0.1:'+new URL(url).port;
// Two separate SSH connections, as when the generator and the tracker sit on
// different hosts and both reach the coordinator.
const back=spawn('ssh',[...ssh,'-N','-R',dir+'/io/http-far:127.0.0.1:'+loop,host],{stdio:['ignore','ignore','inherit']});
const main=spawn('ssh',[...ssh,'-L','127.0.0.1:'+loop+':'+dir+'/io/http-near',
  '-R',dir+'/io/pg-far:'+local(process.env.DATABASE_URL!),'-R',dir+'/io/redis-far:'+local(process.env.REDIS_URL!),host,
  'export RELAY='+quote(source('paths-relay.mjs'))+' DRIVER='+quote(source('paths-driver.mjs'))+'; bash -c '+
  quote(source('paths-host.sh'))+' lab '+[dir,'trackarr-paths-'+id.slice(0,8),binary.length,dump.length,nodeImage].join(' ')],
{stdio:['pipe','pipe','inherit']});
const done=once(main,'exit');
main.stdin.on('error',()=>{});
const lines=createInterface({input:main.stdout})[Symbol.asyncIterator]();
const columns=['lag','socket','request','handler','read','response','total'] as const;
type Window={condition:string;failed:number;rows:number[][]};
const windows:Window[]=[];
try {
  main.stdin.write(binary);
  main.stdin.write(dump);
  main.stdin.write(process.env.REDIS_PASSWORD+'\n'+secret()+'\n');
  main.stdin.write(JSON.stringify({hashes:corpus.map(c=>c.hash),owner,reader,
    redisPassword:process.env.REDIS_PASSWORD,prefix:'paths-'})+'\n');
  assert.equal((await lines.next()).value,'READY','Remote lab setup failed');
  // Each round runs the conditions forwards then backwards.
  // One extra window per route comes first: a cold generator distorts its own
  // measurements. These are saved as warmup and left out of the comparison.
  const warmup=plan.conditions.filter((c,i,all)=>all.findIndex(o=>o.route===c.route)===i).map(c=>({...c,key:'warmup'}));
  const order=[...warmup,...Array.from({length:Number(rounds)},()=>[...plan.conditions,...[...plan.conditions].reverse()]).flat()];
  for(const {key,...condition} of order) {
    main.stdin.write(JSON.stringify({...condition,seconds:plan.seconds})+'\n');
    const line=await lines.next();
    assert(!line.done,'Generator stopped');
    const result:Omit<Window,'condition'>=JSON.parse(line.value);
    windows.push({condition:key,...result});
    writeFileSync(out+'/window-'+windows.length+'.json',JSON.stringify(windows.at(-1)));
    await sleep(300);
  }
} finally {
  main.stdin.end();
  const timer=setTimeout(()=>main.kill(),30_000);
  const [code]=await done;
  clearTimeout(timer);
  back.kill();
  await sql.end();
  if(code!==0) { console.error('Remote lab exit',code); process.exitCode=1; }
}

const report=plan.conditions.map(({key})=>{
  const group=windows.filter(w=>w.condition===key);
  const all=group.flatMap(w=>w.rows);
  const phases=Object.fromEntries(columns.map((c,i)=>[c,summary(all.map(r=>Math.max(0,r[i]!)))]));
  // Clock alignment error shows up as a negative path time.
  const negative=Math.min(...all.map(r=>Math.min(r[2]!,r[5]!)));
  const slow=[...all].sort((a,b)=>b[6]!-a[6]!).slice(0,Math.ceil(all.length/100));
  const share=Object.fromEntries((['socket','request','handler','response'] as const).map(c=>{
    const i=columns.indexOf(c);
    return [c,slow.reduce((n,r)=>n+r[i]!,0)/slow.reduce((n,r)=>n+r[6]!,0)*100];
  }));
  const each=group.map(w=>summary(w.rows.map(r=>r[6]!)));
  const spread=(p:'p95'|'p99')=>(Math.max(...each.map(s=>s[p]))/Math.min(...each.map(s=>s[p]))-1)*100;
  return {key,failed:group.reduce((n,w)=>n+w.failed,0),phases,negativeMs:negative,slowestShare:share,
    loads:all.filter(r=>r[7]).length,windows:each,spread95:spread('p95'),spread99:spread('p99')};
});
const control=report.find(r=>r.key===plan.control)!;
const noisy=control.spread95>5 || control.spread99>10;
const comparison=report.map(r=>({...r,delta95:(r.phases.total!.p95/control.phases.total!.p95-1)*100,
  delta99:(r.phases.total!.p99/control.phases.total!.p99-1)*100}));
writeFileSync(out+'/report.json',JSON.stringify({plan:name,host,control:plan.control,noisy,swarms:plan.swarms,seconds:plan.seconds,
  binarySHA256:sha256(binary),nodeImage,comparison},null,2)+'\n');
console.log(out,'control',plan.control,noisy?'NOISY':'stable');
console.table(comparison.map(r=>{
  const p=r.phases;
  const fixed=(n:number)=>Number(n.toFixed(2));
  return {key:r.key,failed:r.failed,loads:r.loads,p50:fixed(p.total!.p50),p95:fixed(p.total!.p95),p99:fixed(p.total!.p99),max:fixed(p.total!.max),
    socket99:fixed(p.socket!.p99),request99:fixed(p.request!.p99),handler99:fixed(p.handler!.p99),response99:fixed(p.response!.p99),
    lag99:fixed(p.lag!.p99),spread95:fixed(r.spread95),spread99:fixed(r.spread99),d95:fixed(r.delta95),d99:fixed(r.delta99)};
}));
if(windows.some(w=>w.failed)) process.exitCode=1;
