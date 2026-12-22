import { describe, expect, it } from 'vitest';
import { candidates, largestSet, openWindow, plan, policy } from '../tools/preservation/policy';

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
    expect(plan(ranked,2)?.id).toBe('b');
    expect(plan(ranked,1)?.id).toBe('a');
    expect(plan([pool[0]!],2)?.id).toBe('a');
    expect(plan([],2)).toBeUndefined();
    expect(largestSet(pool).map(o=>o.id).sort()).toEqual(['b','c']);
  });
  it('prioritizes the smallest reserved fraction then the highest declared rate',()=>{
    const pool=[offer,{...offer,id:'b',rate:2048},{...offer,id:'c',rate:4096}];
    expect(candidates(item,50,pool,[],o=>o.id==='c'?1000:0).map(o=>o.id)).toEqual(['b','a','c']);
  });
});
