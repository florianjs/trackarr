import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { monitorSchema } from '../server/federation/monitor';
import { canRequestCheck, monitorPageSize, nextStep, reasons } from '../shared/utils/federationMonitor';
import { hintKey } from '../app/utils/featureHints';

const list={action:'list',filter:'attention',search:' film ',after:null};
const hash='f'.repeat(40);
const id=randomUUID();

describe('catalogue monitor',()=>{
  it('accepts known filters and complete positions only',()=>{
    for (const filter of [...reasons,'attention','all']) {
      const cursor={hash,id:filter==='single'?'':id};
      expect(monitorSchema.parse({...list,filter,after:cursor})).toMatchObject({search:'film',after:cursor});
    }
    for (const invalid of [{filter:'private'},{search:'a'.repeat(121)},{after:{hash}},
      {after:{hash:'garbage',id}},{after:{hash,id:'invalid'}},{offset:0},{approved:true}]) {
      expect(monitorSchema.safeParse({...list,...invalid}).success).toBe(false);
    }
  });
  it('only accepts distinct case IDs up to a single page',()=>{
    const check=(ids:string[])=>monitorSchema.safeParse({action:'recheck',ids}).success;
    const full=Array.from({length:monitorPageSize},()=>randomUUID());
    expect(check(full)).toBe(true);
    for (const ids of [[],[hash],[id,id],[...full,id]]) expect(check(ids)).toBe(false);
  });
  it('keeps link recovery and new mandates outside the batch action',()=>{
    expect(reasons.filter(canRequestCheck)).toEqual(['waiting','lost','stale','withdrawn','verified']);
    expect(nextStep('paused')).toBe('resume');
    expect(nextStep('changed')).toBe('replace');
    expect(nextStep('untracked')).toBe('issue');
    expect(hintKey('coverage',{id:'member'},false)).toBeNull();
    expect(hintKey('coverage',{id:'admin',isAdmin:true},false)).toContain(':coverage:');
  });
});
