import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';

const directory=process.argv[2];
const report=['# Peer discovery · warm announce cost','',
  'Three four-second trials per mode after a one-second warm-up. Medians in ns, peak process RSS in MiB, total user + system CPU in seconds. Each process includes setup. HTTP, SQL, Redis and partner traffic are outside this test.','',
  '| Population | Mode | p50 | p95 | Δ95 | p99 | Δ99 | RSS | CPU | Response bytes per trial |',
  '|---|---|---:|---:|---:|---:|---:|---:|---:|---:|'];
function measure(profile,mode) {
  const log=readFileSync(directory+'/'+profile+'-'+mode+'.log','utf8');
  const trials=log.split('\n').filter(l=>l.startsWith('RESULT ')).map(l=>l.slice(7).split(' ').map(Number));
  assert.equal(trials.length,3);
  for (const [index,row] of trials.entries()) {
    assert.equal(row[0],index+1);
    assert.equal(row[1],524288);
    assert.equal(row[5],trials[0][5]);
    assert(row[6]>=4000000 && row[6]<4050000);
  }
  const median=i=>trials.map(row=>row[i]).sort((a,b)=>a-b)[1];
  const mac=log.match(/(\d+)\s+maximum resident set size/);
  const rss=mac?Number(mac[1])/1048576:Number(log.match(/Maximum resident set size \(kbytes\): (\d+)/)?.[1])/1024;
  const cpu=log.match(/([\d.]+) user\s+([\d.]+) sys/);
  const seconds=cpu?Number(cpu[1])+Number(cpu[2]):Number(log.match(/User time \(seconds\): ([\d.]+)/)?.[1])+Number(log.match(/System time \(seconds\): ([\d.]+)/)?.[1]);
  assert(Number.isFinite(rss+seconds));
  return {p50:median(2),p95:median(3),p99:median(4),rss:rss.toFixed(1),cpu:seconds.toFixed(2),bytes:median(5)};
}
let passed=true;
for (const name of ['spread-300000','spread-60000','spread-120000','hot-300000']) {
  const baseline=measure(name,'off');
  for(const mode of ['off','on']) {
    const m=mode==='off'?baseline:measure(name,mode);
    const delta=key=>mode==='off'?'':((m[key]/baseline[key]-1)*100).toFixed(2)+'%';
    if(m.p95>baseline.p95*1.05 || m.p99>baseline.p99*1.1) passed=false;
    // The compact list grows from 96 to 102 bytes, adding a bencode length digit.
    assert.equal(m.bytes-baseline.bytes,mode==='off'||name.startsWith('hot')?0:524288/8*7);
    report.push('| '+[name,mode,m.p50,m.p95,delta('p95'),m.p99,delta('p99'),m.rss,m.cpu,m.bytes].join(' | ')+' |');
  }
}
report.push('',passed?'Within both latency targets.':'Hold expansion. At least one median exceeds +5% p95 or +10% p99.','');
writeFileSync(directory+'/report.md',report.join('\n'));
console.log(report.join('\n'));
if(!passed) process.exitCode=1;
