import { describe, expect, it } from 'vitest';
import { HOUR, classify, observe, type WatchSample } from '../shared/utils/sourceWatch';

describe('hourly source monitoring', () => {
  function history(values: number[]) {
    let sample: WatchSample | undefined;
    for (const [i,n] of values.entries()) sample = observe(sample, (i+1)*HOUR, 1, n, 3);
    return sample!;
  }
  it('distinguishes gaps, no sources, one site and tested recovery', () => {
    expect(classify(null)).toBe('unknown');
    expect(classify(0)).toBe('none');
    expect(classify(80)).toBe('single');
    expect(classify(1,1)).toBe('multiple');
    expect(classify(0,0,1)).toBe('controlled');
    expect(classify(null,1,1)).toBe('unknown');
  });
  it('waits for confirmation and ignores a temporary disappearance', () => {
    expect(history([2,0,1,2]).alert).toBe(false);
    expect(history([0,1,0]).alert).toBe(true);
    expect(history([0,1,0,2,1]).alert).toBe(true);
    expect(history([0,1,0,2,2]).alert).toBe(false);
  });
  it('does not turn a repeated sample, outage or maintenance into a campaign', () => {
    const row = history([0,0]);
    expect(observe(row, 2*HOUR+1, 1, 0, 4)).toBe(row);
    expect(observe(row, 4*HOUR, 1, 0, 4)).toMatchObject({alert:false, lastCompletion:null});
    expect(observe(row, 3*HOUR, 3*HOUR, 0, 4)).toMatchObject({alert:false, lastCompletion:null});
    expect(observe(row, 30*HOUR, 1, 0, 4).history).toBe('.'.repeat(23)+'0');
  });
  it('retains the last real observation, caps counts and expires calls', () => {
    const old = history([12,0,1,0]);
    expect(old.history.endsWith('2010')).toBe(true);
    const next = observe({...old,callUntil:5*HOUR}, 5*HOUR, 1, 0, 4);
    expect(next).toMatchObject({callUntil:null,lastSeen:3*HOUR,lastCompletion:5*HOUR});
    expect(observe(next,6*HOUR,1,0,2).lastCompletion).toBe(5*HOUR);
  });
});

// Lab inputs only. No partner ingestion or bonus writes in the application.
describe('preservation pilot', () => {
  it('a duplicate device, missing pieces and unverified partner claims cannot prove preservation', () => {
    const signals = [
      {site:'B', device:'same', complete:true, verified:true, fresh:true},
      {site:'B', device:'same', complete:true, verified:true, fresh:true},
      {site:'C', device:'fake', complete:true, verified:false, fresh:true},
      {site:'D', device:'old', complete:true, verified:true, fresh:false},
      {site:'E', device:'partial', complete:false, verified:true, fresh:true},
    ];
    const count = (rows:typeof signals) => new Set(rows.filter(s=>s.complete && s.verified && s.fresh).map(s=>s.site)).size;
    const observed = count(signals);
    expect(observed).toBe(1);
    expect(classify(1,observed)).toBe('multiple');
    expect(classify(0,count(signals.slice(2)))).toBe('none');
  });
  it('models a single local award after six confirmed hours, bounded by member and campaign', () => {
    const ledger = new Set<string>();
    const spent = new Map<string,number>();
    let budget = 25;
    function propose(member:string, torrent:string, hours:number, local:boolean, otherBonus:boolean) {
      const key = JSON.stringify(['pilot-1',member,torrent]);
      if (ledger.has(key) || !local || otherBonus || hours < 6) return 0;
      const used = spent.get(member) ?? 0;
      const points = Math.min(10,15-used,budget);
      if (points > 0) {
        ledger.add(key);
        spent.set(member,used+points);
        budget -= points;
      }
      return points;
    }
    expect(propose('a','1',5,true,false)).toBe(0);
    expect(propose('a','1',6,false,false)).toBe(0);
    expect(propose('a','1',6,true,true)).toBe(0);
    expect(propose('a','1',6,true,false)).toBe(10);
    for (let i=0;i<500;i++) expect(propose('a','1',6,true,false)).toBe(0);
    expect(propose('a','2',6,true,false)).toBe(5);
    expect(propose('b','1',6,true,false)).toBe(10);
    expect(propose('c','1',6,true,false)).toBe(0);
    expect(budget).toBe(0);
    expect(ledger.size).toBe(3);
  });
});
