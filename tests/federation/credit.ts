// Upload credit through the real tracker binary and ledger, cheats included.
// LAB_CREDIT_BASELINE=1 checks a binary from before departures counted.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { setTimeout as sleep } from 'node:timers/promises';
import { categories, torrents, users } from '../../server/db/schema';
import { port, secret, stop } from './v1/cluster';
import { sample } from './partition/metrics';
import { databaseFor } from './partition/services';

const MIB=1024*1024,size=16*MIB;
const old=process.env.LAB_CREDIT_BASELINE==='1';
const {sql,db,database}=databaseFor('a');
await db.insert(categories).values({id:'local',name:'Local',slug:'local'});
const [http,internal]=[await port(),await port()];
const tracker=spawn(process.env.LAB_TRACKER_BINARY??'tracker/target/debug/trackarr-tracker',[],{stdio:'ignore',env:{
  DATABASE_URL:database,DB_SSL:'false',REDIS_URL:process.env.REDIS_URL,REDIS_PASSWORD:process.env.REDIS_PASSWORD,
  REDIS_KEY_PREFIX:'credit:',IP_HASH_SECRET:secret(),TRACKER_INTERNAL_TOKEN:secret(),TRACKER_HTTP_PORT:String(http),
  TRACKER_INTERNAL_PORT:String(internal),TRACKER_LOOPBACK_ONLY:'true',TRACKER_FLUSH_INTERVAL:'1',RUST_LOG:'error',
}});

type Step={as:string;peer?:number;left:number;up?:number;down?:number;event?:string};
let wave=0;
async function play(name:string,expected:number,steps:Step[]) {
  const index=wave++;
  const {hash,info,bytes}=sample('a',index);
  const keys=new Map(['seed','friend','thief'].map(who=>[who,secret().slice(0,32)]));
  await db.insert(users).values([...keys].map(([who,passkey])=>({id:who+index,username:who+index,passkey})));
  await db.insert(torrents).values({id:info.name,name:info.name,uploaderId:'seed'+index,size,infoHash:hash,
    torrentData:bytes,isApproved:true,categoryId:'local'});
  for(const [i,s] of steps.entries()) {
    // Identical announces within two seconds are ignored, and credit is rate limited.
    if(i) await sleep(1100);
    const url='http://127.0.0.1:'+http+'/announce?info_hash='+hash.replace(/../g,b=>'%'+b)+'&passkey='+keys.get(s.as)+
      '&peer_id=-TR4000-'+String(index).padStart(4,'0')+String(s.peer??s.as.length).padStart(8,'0')+'&port=6881&compact=1&left='+s.left+
      '&uploaded='+(s.up??0)+'&downloaded='+(s.down??0)+(s.event?'&event='+s.event:'');
    const body=await (await fetch(url,{signal:AbortSignal.timeout(5000)})).text();
    assert(name.includes('stolen') || !body.includes('failure reason'),name+': '+body);
  }
  await sleep(2500);
  const [row]=await sql`select uploaded from users where id=${'seed'+index}`;
  const credited=Number(row!.uploaded);
  assert.equal(credited,old?0:expected,name);
  console.log('OK',name,credited/MIB,'MiB credited');
}

const start:Step={as:'seed',left:0,event:'started'};
const join:Step={as:'friend',left:size,event:'started'};
const wait:Step={...join,event:undefined};
const claim:Step={as:'seed',left:0,up:size};
try {
  for(let i=0;i<100;i++) {
    if((await fetch('http://127.0.0.1:'+internal+'/health').catch(()=>null))?.ok) break;
    await sleep(100);
  }
  await Promise.all([
    play('download finished between two announces',size,[start,join,{as:'friend',left:0,down:size,event:'completed'},claim]),
    play('partial download that stopped',5*MIB,[start,join,{as:'friend',left:size-5*MIB,down:5*MIB,event:'stopped'},claim]),
    play('same upload claimed again',size,[start,join,{as:'friend',left:0,down:size,event:'completed'},claim,wait,
      {...wait,event:'stopped'},{...claim,up:2*size}]),
    play('nobody else on the torrent',0,[start,{...start,event:undefined},claim]),
    play('joined and left without data',0,[start,join,{...wait,event:'stopped'},claim]),
    play('own second client',0,[start,{...join,as:'seed',peer:9},{as:'seed',peer:9,left:0,down:size,event:'completed'},claim]),
    play('accomplice with a forged counter',size,[start,join,{as:'friend',left:0,down:2**50,event:'stopped'},{...claim,up:2**40}]),
    play('stolen peer id',0,[start,join,{as:'thief',peer:6,left:0,down:size,event:'completed'},
      {...join,event:'stopped'},claim]),
  ]);
} finally {
  await stop(tracker);
  await sql.end();
}
