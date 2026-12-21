import assert from 'node:assert/strict';
import { spawn, type ChildProcess } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { once } from 'node:events';
import { readFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { createInterface } from 'node:readline';
import postgres from 'postgres';

export const secret=()=>randomBytes(32).toString('hex');
export async function port() {
  const socket=createServer().listen(0,'127.0.0.1');
  await once(socket,'listening');
  const address=socket.address();
  assert(address && typeof address!=='string');
  socket.close();
  await once(socket,'close');
  return address.port;
}
export async function stop(process:ChildProcess) {
  if (process.exitCode!==null || process.signalCode!==null) return;
  const done=once(process,'exit');
  process.kill();
  await done;
}

const script=readFileSync('tests/federation/v1/cluster.sh','utf8');
const ssh=['-o','BatchMode=yes','-o','ConnectTimeout=10','-o','ServerAliveInterval=10',
  '-o','ServerAliveCountMax=3','-o','ExitOnForwardFailure=yes','-o','ForwardAgent=no'];
const [origin,west,east]=process.argv.slice(4);
const hosts={A:origin,B:west,C:east,D:west,E:east};
export type Name=keyof typeof hosts;
export const remote=process.argv[3]==='--vps';
if (remote) {
  assert(new Set([origin,west,east]).size===3);
  for (const host of Object.values(hosts)) assert(host && /^[a-zA-Z0-9][a-zA-Z0-9._-]*$/.test(host),'SSH alias required');
}
export const topology=remote?hosts:'local';

// Use an independent SSH session for a manual file handoff. Buffer only the
// encrypted envelope on the destination. EOF before the expected length
// discards the partial delivery and reports a distinct exit status.
export async function upload(name:'D'|'E',body:Buffer,cut=false) {
  assert(remote);
  const bytes=cut?body.subarray(0,Math.floor(body.length/2)):body;
  const command="python3 -c 'import sys; data=sys.stdin.buffer.read(); "+
    "sys.exit(42) if len(data)!="+body.length+" else sys.stdout.buffer.write(data)'";
  const child=spawn('ssh',[...ssh,hosts[name]!,command],{stdio:['pipe','pipe','inherit']});
  const done=once(child,'exit');
  child.stdin.end(bytes);
  const chunks:Buffer[]=[];
  for await (const chunk of child.stdout) chunks.push(Buffer.from(chunk));
  const [code]=await done;
  assert.equal(code,cut?42:0);
  const accepted=Buffer.concat(chunks);
  assert(cut?accepted.length===0:accepted.equals(body));
  return accepted;
}

export async function cluster(name:Name) {
  const host=hosts[name]!;
  const password=randomBytes(24).toString('hex');
  const child=remote?
    spawn('ssh',[...ssh,host,"bash -c '"+script.replaceAll("'","'\\''")+"' lab "+(name==='A'?'native':'docker')],{stdio:['pipe','pipe','inherit']}):
    spawn('bash',['tests/federation/v1/cluster.sh','local'],{stdio:['pipe','pipe','inherit']});
  const lines=createInterface({input:child.stdout})[Symbol.asyncIterator]();
  const exit=once(child,'exit');
  child.stdin.write(password+'\n');
  let tunnel:ChildProcess|undefined;
  async function close() {
    if (tunnel) await stop(tunnel);
    child.stdin.end();
    const result=await lines.next();
    const [code]=await exit;
    assert.equal(code,0,'cluster cleanup '+name);
    assert.equal(result.value,'RELEASED');
    console.log('Released',name);
  }
  try {
    const line=await lines.next();
    assert(!line.done && /^READY \d+$/.test(line.value),'cluster startup '+name);
    const dbPort=Number(line.value.split(' ')[1]);
    const local=remote?await port():dbPort;
    if (remote) {
      const relay=spawn('ssh',[...ssh,'-L','127.0.0.1:'+local+':127.0.0.1:'+dbPort,host,
        'echo READY; cat >/dev/null'],{stdio:['pipe','pipe','inherit']});
      tunnel=relay;
      const ready=await createInterface({input:relay.stdout})[Symbol.asyncIterator]().next();
      assert.equal(ready.value,'READY','SSH forwarding '+name);
    }
    const url='postgres://postgres:'+password+'@127.0.0.1:'+local+'/rehearsal';
    const sql=postgres(url,{max:1,onnotice:()=>{}});
    try {
      const [empty]=await sql`select current_database() as db, to_regclass('public.users') as existing`;
      assert(empty?.db==='rehearsal' && empty.existing===null);
      await sql.unsafe(readFileSync(process.argv[2]!,'utf8')).simple();
      await sql`set search_path to public`;
      // Schema dumps exclude the singleton ledger created by the post-push hooks.
      await sql.unsafe(readFileSync('server/db/migrations/federation-hooks.sql','utf8')).simple();
    } finally { await sql.end(); }
    console.log('Empty schema ready',name,remote?host:'local');
    return {name,url,close};
  } catch (error) {
    await close().catch(()=>console.error('Check cleanup of',name));
    throw error;
  }
}
