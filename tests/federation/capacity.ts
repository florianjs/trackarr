import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import postgres from 'postgres';
import { drizzle } from 'drizzle-orm/postgres-js';
import * as schema from '../../server/db/schema';
import {
  advance, book, capacityReport, defaults, emptyLedger, finish, reserve, settle,
} from '../../server/federation/capacity';
import { MAX_RESPONSE } from '../../server/federation/protocol';
import { Overloaded } from '../../server/federation/lease';

const url=process.env.DATABASE_URL || '';
assert.match(url,/^postgres:\/\/postgres:[a-f0-9]{48}@127\.0\.0\.1:\d+\/lab_a$/);
const sql=postgres(url);
const db=drizzle(sql,{schema});
const MiB=1024**2;
type Grant=Awaited<ReturnType<typeof reserve>>;

async function worker(id:string):Promise<Grant> {
  const child=spawn(process.execPath,['--import','tsx','tests/federation/capacity.ts',id],{
    env:{PATH:process.env.PATH,DATABASE_URL:url},stdio:['ignore','pipe','inherit'],
  });
  let body='';
  child.stdout.on('data',data=>{body+=data.toString();});
  const [code]=await once(child,'close');
  assert.equal(code,0);
  return JSON.parse(body);
}

async function compete() {
  const before=await capacityReport(db);
  assert(before);
  const policy={...defaults,output:1,parallel:2};
  await capacityReport(db,{policy,revision:0});
  assert.equal(await capacityReport(db,{policy:defaults,revision:0}),null);
  const grants=await Promise.all([worker('D'),worker('E')]);
  const [sample]=await sql`select count(*)::int as connections,
    count(*) filter (where pid<>pg_backend_pid() and xact_start is not null)::int as transactions
    from pg_stat_activity where datname=current_database() and backend_type='client backend'`;
  assert(sample && sample.transactions===0);
  console.log('Between reservation and settlement',sample);
  assert.deepEqual(grants.map(g=>g.bytes).sort(),[3*MiB,4*MiB]);
  assert.equal((await capacityReport(db))?.active,2);
  await assert.rejects(reserve(db,{side:'input',id:'other',max:4096}),Overloaded);
  await Promise.all(grants.map(g=>settle(db,g,g.bytes,g.bytes-1024)));
  await assert.rejects(settle(db,grants[0]!,0,0),Overloaded);
  const after=await capacityReport(db);
  assert(after && after.active===0 && after.output.bytes===MAX_RESPONSE);
  assert.equal(after.input.delayed,1);
  console.log('OK two independent Node processes, 7 MiB aggregate, two slots, stale policy and duplicate settlement rejected');
}

// Deterministic exercise of the production byte allocator. Synthetic envelopes,
// one-second simulation clock, no actual Internet or media traffic.
function scenario() {
  const start=1_000_000;
  const site=(rate:number)=>({ledger:emptyLedger(start),policy:{...defaults,output:rate,restore:rate,peer:1024},
    remaining:0,finish:0,peak:0});
  const nodes={A:site(0),B:site(64),C:site(640),D:site(512),E:site(512)};
  const targets=['D','E'] as const;
  const senders=['B','C'] as const;
  const useful=64*1024;
  const bytes=Buffer.byteLength(JSON.stringify({data:Buffer.alloc(useful).toString('base64')}));
  const copies=240;
  nodes.D.remaining=nodes.E.remaining=copies;
  const history:number[]=[];
  for (let second=0;second<=900;second++) {
    for (const n of Object.values(nodes)) advance(n.ledger,n.policy,start+second*1000);
    if (second===20) nodes.C.policy.output=nodes.C.policy.restore=16;
    for (const src of senders) {
      const sender=nodes[src];
      // The next custodian can cover either destination, once both signatures exist.
      for (let step=0;step<40;step++) {
        const to=targets[(step+second)%2]!;
        const receiver=nodes[to];
        if (!receiver.remaining) continue;
        const out=book(sender.ledger,sender.policy,{side:'output',id:to,max:bytes,manual:true}).ticket;
        if (!out) break;
        const input=book(receiver.ledger,receiver.policy,{side:'input',id:src,max:bytes,manual:true}).ticket;
        if (!input) { finish(sender.ledger,out.token,0,0); continue; }
        finish(sender.ledger,out.token,bytes,useful);
        finish(receiver.ledger,input.token,bytes,useful);
        sender.finish=second;
        if (!--receiver.remaining) receiver.finish=second;
      }
    }
    const emitted=nodes.B.ledger.output.bytes;
    for (const [j,prior] of history.entries()) assert(emitted-prior<=2*MiB+(second-j)*64*1024);
    history.push(emitted);
    if (second===20) for (const to of targets) nodes[to].peak=nodes[to].remaining;
    if (!nodes.D.remaining && !nodes.E.remaining) break;
  }
  assert.equal(nodes.A.ledger.output.bytes,0);
  assert.equal(nodes.B.ledger.output.useful+nodes.C.ledger.output.useful,2*copies*useful);
  console.log('Completion seconds',nodes.D.finish,nodes.E.finish);
  assert(Math.abs(nodes.D.finish-nodes.E.finish)<=5);
  for (const [name,n] of Object.entries(nodes)) {
    const l=n.ledger[name==='D'||name==='E'?'input':'output'];
    console.log(JSON.stringify({site:name,useful:l.useful,overhead:l.bytes-l.useful,seconds:n.finish,
      pendingAt20s:n.peak,pending:n.remaining,delayed:l.delayed}));
  }
}
try {
  const arg=process.argv[2];
  if (arg) {
    assert(['D','E'].includes(arg));
    await sql`select 1`;
    const cpu=process.cpuUsage();
    const start=performance.now();
    const grant=await reserve(db,{side:'output',id:arg,max:4*MiB});
    const elapsed=performance.now()-start;
    const cost=process.cpuUsage(cpu);
    console.error('Worker',arg,'database admission ms',elapsed.toFixed(2),'Node CPU ms',((cost.user+cost.system)/1000).toFixed(2));
    console.log(JSON.stringify(grant));
  } else {
    await compete();
    scenario();
  }
} finally { await sql.end(); }
