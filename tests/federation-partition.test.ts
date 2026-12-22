import { describe, expect, it } from 'vitest';
import { corpus, sha256, summary } from './federation/partition/metrics';
import { arrivals, comparisons, plan, rates, type Window } from './federation/partition/workload';

describe('federation partition measurements',()=>{
  it('pins the exact inputs of the short and full exercises outside the databases',()=>{
    const full = corpus(6);
    expect(new Set(full.map(row=>row.hash)).size).toBe(18);
    expect(full.filter(row=>row.wave<2)).toEqual(corpus(2));
    expect(sha256(JSON.stringify(full)+'\n')).toBe('9082590a5ba0a5f73572189bf713340fdf83780a4a09bf60244631506725d3da');
    expect(sha256(JSON.stringify(corpus(2))+'\n')).toBe('0d2ca8e8252220519f45a118fd2cb23c6e3b5964671ea22e410ed9c8af6a2549');
  });

  it('uses the nearest rank, keeps outliers and leaves the raw samples in order',()=>{
    const values = Array.from({length:200},(_,i)=>200-i);
    values[0] = 10000;
    expect(summary(values)).toEqual({n:200,p50:100,p95:190,p99:198,max:10000});
    expect(values[0]).toBe(10000);
    expect(summary([8.25])).toEqual({n:1,p50:8.25,p95:8.25,p99:8.25,max:8.25});
    for (const invalid of [[],[NaN],[Infinity],[-1]]) expect(()=>summary(invalid)).toThrow();
  });
});

describe('concurrent HTTP and recovery workload',()=>{
  it('pins the catalogue publications for both load sequences',()=>{
    expect(sha256(JSON.stringify(corpus(4))+'\n')).toBe('850accd3230aff0c7994cebcc4c310d80a03bb24f9ae222cff72527fcf7ac6ce');
    expect(sha256(JSON.stringify(corpus(8))+'\n')).toBe('70852eecc3c925fbdf3d9c9242b1f326301d94fae28727bcc53d45f75ae57b64');
  });

  function fixture():Window[] {
    return plan.map((rebuilding,i)=>({
      rebuilding,blocked:i%2===1,traffic:{start:0,end:8000,sites:(['a','b','c'] as const).map(name=>{
        const n=9*rates[name];
        return {name,latency:Array<number>(n).fill(1),lag:Array<number>(n).fill(0),bytes:71*n};
      })},
    }));
  }

  it('schedules a double first second followed by seven steady seconds per site',()=>{
    for (const rate of Object.values(rates)) {
      const due=arrivals(rate);
      expect(due).toHaveLength(9*rate);
      expect(new Set(due).size).toBe(due.length);
      expect(due[0]).toBe(0);
      for (let second=0;second<8;second++) {
        expect(due.filter(t=>Math.floor(t/1000)===second)).toHaveLength(second?rate:rate*2);
      }
    }
  });

  it('keeps outage controls separate and detects drift and slow responses',()=>{
    const windows=fixture();
    const clean=comparisons(windows);
    expect(clean).toHaveLength(6);
    expect(clean.every(r=>!r.noisy && !r.over)).toBe(true);
    expect(comparisons(windows.slice(0,4)).every(r=>r.noisy===null)).toBe(true);
    windows[6]!.traffic.sites[0]!.latency.fill(1.2);
    windows[1]!.traffic.sites[1]!.latency.fill(1.3);
    const result=comparisons(windows);
    expect(result.filter(r=>r.noisy)).toMatchObject([{name:'a',blocked:false}]);
    expect(result.filter(r=>r.over)).toMatchObject([{name:'b',blocked:true}]);
  });

  it('rejects a missing run, dropped responses, wrong phase or site order',()=>{
    expect(()=>comparisons(fixture().slice(1))).toThrow();
    const windows=fixture();
    windows[0]!.traffic.sites[0]!.latency.pop();
    expect(()=>comparisons(windows)).toThrow();
    const swapped=fixture();
    swapped[0]!.traffic.sites.reverse();
    expect(()=>comparisons(swapped)).toThrow();
    const phase=fixture();
    phase[0]!.rebuilding=true;
    expect(()=>comparisons(phase)).toThrow();
  });
});
