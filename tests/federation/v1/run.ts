import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { cluster, remote, topology, type Name } from './cluster';
import { connect, manifest, digest, type Site } from './fixture';
import { restore } from './restore';
import { testMembers } from './members';
import { checkHandover } from './evidence';

// Keep the signed-off V1 rehearsal artifacts when checking a tracker change.
const suite=process.env.LAB_RELEASE==='1'?'release':process.env.LAB_RUST_ISOLATION==='1'?'rust':'v1';
const handover=process.env.LAB_HANDOVER==='1';
const root='e2e-results/federation/'+(handover?'handover':suite+'/'+(remote?'vps':'local'));
mkdirSync(root,{recursive:true});
const out=handover ? mkdtempSync(root+'/run-') : root;
const path=dirname(process.argv[2]!)+'/anchor.json';
const start=performance.now();
const active=new Map<Name,Awaited<ReturnType<typeof cluster>>>();
const clients:Site[]=[];
const released:Name[]=[];
async function release(db:Awaited<ReturnType<typeof cluster>>) {
  await db.close();
  released.push(db.name);
}
async function launch(name:Name) {
  const db=await cluster(name);
  active.set(name,db);
  return db;
}
async function origin(b:Site,c:Site) {
  const a=await launch('A');
  const child=spawn('./node_modules/.bin/tsx',['tests/federation/v1/prepare.ts',path],{
    stdio:'inherit',env:{PATH:process.env.PATH,A_URL:a.url,B_URL:b.url,C_URL:c.url,B_KEY:b.key,C_KEY:c.key},
  });
  const [code]=await once(child,'exit');
  assert.equal(code,0,'origin preparation');
  await release(a);
  active.delete('A');
}

const frozen=JSON.stringify(manifest,null,2);
writeFileSync(out+'/manifest.json',frozen);
try {
  const b=connect('B',(await launch('B')).url);
  const c=connect('C',(await launch('C')).url);
  clients.push(b,c);
  await origin(b,c);
  const offline=performance.now();
  const anchor=JSON.parse(readFileSync(path,'utf8'));
  const d=connect('D',(await launch('D')).url);
  const e=connect('E',(await launch('E')).url);
  clients.push(d,e);
  const provisionMs=Math.round(performance.now()-offline);
  const recovered=await restore(b,c,d,e,anchor);
  const opened=performance.now();
  const members=await testMembers(d,e);
  assert.equal(readFileSync(out+'/manifest.json','utf8'),frozen);
  const report={at:new Date().toISOString(),topology,manifestSHA256:digest(Buffer.from(frozen)),
    ...recovered,members,elapsedMs:{provisionMs,setup:Math.round(offline-start),recovery:Math.round(opened-offline),
      overall:Math.round(performance.now()-start)}};
  writeFileSync(out+'/results.json',JSON.stringify(report,null,2));
  console.log('Verified',out,report.elapsedMs);
} finally {
  const connections=await Promise.allSettled(clients.map(s=>s.client.end({timeout:3})));
  const cleanup=await Promise.allSettled([...active.values()].map(release));
  for (const result of [...cleanup,...connections]) if (result.status==='rejected') throw result.reason;
}
if (handover) {
  const results=readFileSync(out+'/results.json');
  const receipt={released:released.sort(),resultsSHA256:digest(results)};
  checkHandover(readFileSync(out+'/manifest.json','utf8'),results,receipt);
  writeFileSync(out+'/receipt.json',JSON.stringify(receipt,null,2)+'\n');
  console.log('Handover evidence checked:',out);
}
