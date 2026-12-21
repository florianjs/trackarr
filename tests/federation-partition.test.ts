import { describe, expect, it } from 'vitest';
import { corpus, sha256, summary } from './federation/partition/metrics';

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
