import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { measure, paired, profiles } from './measure.mjs';

const directory=process.argv[2];
const isPaired=process.argv[3]==='--paired';
const report=isPaired ? [
  '# Peer discovery · repeated controls','',
  'Each leg uses a new process with a one-second warm-up and three four-second trials. Latencies are in ns. CPU seconds and peak RSS in MiB include setup. HTTP, SQL, Redis and partner traffic are excluded.','',
  'Compare the median of six trials per mode. Control spread is the higher off-leg median divided by the lower one, minus one. Hold if either the increase or control spread exceeds 5% at p95 or 10% at p99.','',
  '| Population | p95 off | p95 on | Δ95 | Control 95 | p99 off | p99 on | Δ99 | Control 99 | Status |',
  '|---|---:|---:|---:|---:|---:|---:|---:|---:|---|',
] : ['# Peer discovery · warm announce cost','',
  'Three four-second trials per mode after a one-second warm-up. Medians in ns, peak process RSS in MiB, total user + system CPU in seconds. Each process includes setup. HTTP, SQL, Redis and partner traffic are outside this test.','',
  '| Population | Mode | p50 | p95 | Δ95 | p99 | Δ99 | RSS | CPU | Response bytes per trial |',
  '|---|---|---:|---:|---:|---:|---:|---:|---:|---:|'];
let passed=true;
if(isPaired) {
  const results=paired(readFileSync(directory+'/matrix.log','utf8'));
  const pct=ratio=>((ratio-1)*100).toFixed(2)+'%';
  for(const {profile,off,on,drift95,drift99,over,noisy} of results) {
    if(over || noisy) passed=false;
    const status=[over && 'over target',noisy && 'unstable control'].filter(Boolean).join(', ') || 'within targets';
    report.push('| '+[profile,off.p95,on.p95,pct(on.p95/off.p95),pct(drift95),
      off.p99,on.p99,pct(on.p99/off.p99),pct(drift99),status].join(' | ')+' |');
  }
  report.push('','| Population | Leg | Mode | p50 | p95 | p99 | RSS | CPU | Response bytes per trial |',
    '|---|---:|---|---:|---:|---:|---:|---:|---:|');
  for(const {profile,legs} of results) {
    legs.forEach((m,i)=>report.push('| '+[profile,i+1,m.mode,m.p50,m.p95,m.p99,m.rss,m.cpu,m.bytes].join(' | ')+' |'));
  }
} else {
  for (const name of profiles) {
    const read=mode=>measure(readFileSync(directory+'/'+name+'-'+mode+'.log','utf8'));
    const baseline=read('off');
    for(const mode of ['off','on']) {
      const m=mode==='off'?baseline:read(mode);
      const delta=key=>mode==='off'?'':((m[key]/baseline[key]-1)*100).toFixed(2)+'%';
      if(m.p95>baseline.p95*1.05 || m.p99>baseline.p99*1.1) passed=false;
      assert.equal(m.bytes-baseline.bytes,mode==='off'||name.startsWith('hot')?0:524288/8*7);
      report.push('| '+[name,mode,m.p50,m.p95,delta('p95'),m.p99,delta('p99'),m.rss,m.cpu,m.bytes].join(' | ')+' |');
    }
  }
}
report.push('',passed?'Within both latency targets.':'Hold expansion. Check latency changes and control spread before drawing conclusions.','');
writeFileSync(directory+'/report.md',report.join('\n'));
console.log(report.join('\n'));
if(!passed) process.exitCode=1;
