import { describe, expect, it } from 'vitest';
import { candidates, largestSet, openWindow, plan, policy, publishAllowed } from '../tools/preservation/policy';

const now=Date.UTC(2026,11,22,10);
const hash='a'.repeat(40);
const offer={id:'a',host:'a',domain:'x',rate:1024,root:'/a',quota:2000,
  hours:[10],until:new Date(now+7200000).toISOString(),draining:false};
const item={hash,target:2,allowed:['a','b','c','d'],restoreTo:[]};

describe('voluntary preservation',()=>{
  it('rejects overlapping storage, duplicate aliases and unapproved receivers',()=>{
    for (const second of [{...offer,id:'b',root:'/a/sub'},{...offer,root:'/b'}]) {
      expect(policy.safeParse({offers:[offer,second],items:[]}).success).toBe(false);
    }
    expect(policy.safeParse({offers:[offer],items:[{...item,allowed:['a'],restoreTo:['d']}]}).success).toBe(false);
  });
  it('enforces UTC hours, lease deadlines and independent hosts and domains',()=>{
    expect(openWindow(offer,now)).toBe(true);
    expect(openWindow(offer,now+3600000)).toBe(false);
    expect(openWindow({...offer,until:new Date(now).toISOString()},now)).toBe(false);
    const pool=[{...offer,id:'b',domain:'y'},{...offer,id:'c',host:'c'},
      {...offer,id:'d',host:'d',domain:'z'},{...offer,id:'e',host:'e',domain:'w'}];
    expect(candidates(item,1000,pool,[offer],()=>1000).map(o=>o.id)).toEqual(['d']);
    expect(candidates(item,1001,pool,[offer],()=>1000)).toEqual([]);
  });
  it('passes over a first choice that would block the target',()=>{
    const pool=[offer,{...offer,id:'b',domain:'y'},{...offer,id:'c',host:'c'}];
    const ranked=candidates(item,50,pool,[],()=>0);
    expect(ranked[0]?.id).toBe('a');
    expect(plan(ranked,[],2)?.id).toBe('b');
    expect(plan(ranked,[],1)?.id).toBe('a');
    expect(plan([pool[0]!],[],2)?.id).toBe('a');
    expect(plan([],[],2)).toBeUndefined();
    expect(largestSet(pool).map(o=>o.id).sort()).toEqual(['b','c']);
  });
  it('plans around a held copy that blocks a larger set, with the fewest new copies',()=>{
    const at=(id:string,host:string,domain:string)=>({...offer,id,host,domain});
    const a=at('a','a','x'),b=at('b','a','y'),c=at('c','c','x');
    expect(plan([b,c],[a],2)?.id).toBe('b');
    expect(plan([c],[a,b],2)?.id).toBe('c');
    expect(plan([b],[a],2)).toBeUndefined();
    expect(plan([b,c],[a],1)).toBeUndefined();
    // One copy elsewhere is enough: do not replace the held one.
    expect(plan([b,c,at('d','d','z')],[a],2)?.id).toBe('d');
  });
  it('matches an exhaustive search on random pools',()=>{
    let seed=7;
    const pick=(n:number)=>{ seed=(seed*48271)%2147483647; return seed%n; };
    for (let run=0;run<400;run++) {
      const pool=Array.from({length:7},(_,i)=>({...offer,id:'o'+i,host:'h'+pick(4),domain:'d'+pick(4)}));
      const cut=pick(4),held=pool.slice(0,cut),fresh=pool.slice(cut),target=1+pick(4);
      const sets=Array.from({length:128},(_,bits)=>pool.filter((_,i)=>bits>>i&1)).filter(set=>
        new Set(set.map(o=>o.host)).size===set.length && new Set(set.map(o=>o.domain)).size===set.length);
      const goal=Math.min(target,Math.max(...sets.map(set=>set.length)));
      const owned=Math.max(...sets.filter(set=>set.every(o=>held.includes(o))).map(set=>set.length));
      const cost=(set:typeof pool)=>set.filter(o=>fresh.includes(o)).length;
      const full=sets.filter(set=>set.length===goal);
      const least=Math.min(...full.map(cost));
      const next=plan(fresh,held,target);
      if (owned>=goal) expect(next).toBeUndefined();
      else expect(next).toBe(fresh.find(o=>full.some(set=>set.includes(o) && cost(set)===least)));
    }
  });
  it('never leaves a proof back in the report after overlapping withdrawals',async ()=>{
    const banned=new Set<string>(); let report:string[]|null=null,writes=0;
    const withdraw=(id:string)=>{ banned.add(id); report=null; };
    withdraw('a');
    const left=await publishAllowed(['a','b','c'],async rows=>{
      if (++writes===2) withdraw('b'); // After the first check, before the filtered write.
      report=rows;
    },async id=>banned.has(id));
    expect(left).toEqual(['c']);
    expect(report).toEqual(['c']);
  });
  it('prioritizes the smallest reserved fraction then the highest declared rate',()=>{
    const pool=[offer,{...offer,id:'b',rate:2048},{...offer,id:'c',rate:4096}];
    expect(candidates(item,50,pool,[],o=>o.id==='c'?1000:0).map(o=>o.id)).toEqual(['b','a','c']);
  });
});
