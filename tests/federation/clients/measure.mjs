import assert from 'node:assert/strict';

export const profiles=['spread-300000','spread-60000','spread-120000','hot-300000'];

export function measure(log) {
  // With a single CPU libtest prefixes the first result with the test name.
  const trials=log.split('\n').filter(l=>l.includes('RESULT ')).map(l=>{
    const row=l.slice(l.indexOf('RESULT ')+7).trim().split(/\s+/).map(Number);
    assert.equal(row.length,7);
    assert(row.every(Number.isSafeInteger));
    assert(row[2]>0 && row[2]<=row[3] && row[3]<=row[4] && row[5]>0);
    return row;
  });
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
  return {trials,p50:median(2),p95:median(3),p99:median(4),rss:rss.toFixed(1),cpu:seconds.toFixed(2),bytes:median(5)};
}

function combine(legs) {
  const values=legs.flatMap(leg=>leg.trials);
  const median=i=>{
    const ordered=values.map(row=>row[i]).sort((a,b)=>a-b);
    return (ordered[2]+ordered[3])/2;
  };
  return {p50:median(2),p95:median(3),p99:median(4)};
}

export function paired(log) {
  const parts=log.trim().split(/^BEGIN /m);
  assert.equal(parts.shift(),'');
  assert.equal(parts.length,profiles.length*4);
  return profiles.map((profile,index)=>{
    const order=index%2===0 ? ['off','on','on','off'] : ['on','off','off','on'];
    const legs=order.map((mode,i)=>{
      const part=parts.shift().trim();
      const label=[profile,i+1,mode].join(' ');
      assert(part.startsWith(label+'\n') && part.endsWith('\nEND '+label),label);
      assert(part.includes('test result: ok. 1 passed; 0 failed;'));
      const m=measure(part);
      // The compact list grows from 96 to 102 bytes, adding a length digit.
      const expected=524288*(profile.startsWith('hot') ? 372 : 163+(mode==='on'?7/8:0));
      assert.equal(m.bytes,expected);
      return {mode,...m};
    });
    const controls=legs.filter(l=>l.mode==='off');
    const off=combine(controls);
    const on=combine(legs.filter(l=>l.mode==='on'));
    const drift=key=>Math.max(controls[0][key],controls[1][key])/Math.min(controls[0][key],controls[1][key]);
    const noisy=drift('p95')>1.05 || drift('p99')>1.10;
    const over=on.p95>off.p95*1.05 || on.p99>off.p99*1.10;
    return {profile,legs,off,on,drift95:drift('p95'),drift99:drift('p99'),noisy,over};
  });
}
