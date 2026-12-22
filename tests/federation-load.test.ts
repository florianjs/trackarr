import { describe, expect, it } from 'vitest';
import { measure, paired, profiles } from './federation/clients/measure.mjs';

function matrix(p95=105,p99=220,control=100) {
  return profiles.flatMap((name:string,index:number)=>{
    const order=index%2===0 ? ['off','on','on','off'] : ['on','off','off','on'];
    return order.map((mode,i)=>{
      const label=[name,i+1,mode].join(' ');
      const times=mode==='on'? [p95,p99] : [i<2?100:control,200];
      const bytes=name.startsWith('hot')?195035136:mode==='on'?85917696:85458944;
      const rows=[1,2,3].map(n=>['RESULT',n,524288,50,...times,bytes,4000000].join(' '));
      return ['BEGIN '+label,'test tracker::tests::load::population ... '+rows.join('\n'),
        'test result: ok. 1 passed; 0 failed;', 'Maximum resident set size (kbytes): 1024',
        'User time (seconds): 1.00','System time (seconds): 0.06','END '+label].join('\n');
    });
  }).join('\n');
}

describe('peer lab controls',()=>{
  it('accepts inclusive thresholds and both time formats',()=>{
    for(const result of paired(matrix())) {
      expect(result.over).toBe(false);
      expect(result.noisy).toBe(false);
      expect(result.legs[0]?.rss).toBe('1.0');
    }
    const mac=matrix().split('END ')[0]!.replace('Maximum resident set size (kbytes): 1024',
      '1048576  maximum resident set size\n 1.00 user 0.06 sys');
    expect(measure(mac)).toMatchObject({rss:'1.0',cpu:'1.06'});
  });

  it('separates drift between controls from increases at either percentile',()=>{
    expect(paired(matrix(106,220))[0]).toMatchObject({over:true,noisy:false});
    expect(paired(matrix(105,221))[0]).toMatchObject({over:true,noisy:false});
    expect(paired(matrix(100,200,106))[0]).toMatchObject({over:false,noisy:true});
  });

  it('uses the six trial values instead of averaging two process medians',()=>{
    const log=matrix().replace('100 200','80 200').replace('100 200','80 200');
    expect(paired(log)[0]?.off.p95).toBe(100);
  });

  it('rejects missing legs, swapped modes, time overruns and incorrect compact response sizes',()=>{
    const log=matrix();
    for(const invalid of [log.slice(0,-10),log.replace('1 off','1 on'),log.replace('4000000','4050000'),
      log.replace('85917696','85458944'),log.replace('524288','524287'),log.replace('RESULT 2','RESULT 1')]) {
      expect(()=>paired(invalid)).toThrow();
    }
  });
});
