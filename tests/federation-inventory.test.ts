import { describe, expect, it } from 'vitest';
import { advanceWindow, readWindow, resumeWindow, WINDOW_MS } from '../server/federation/inventory';
import { BASELINE, PAGE } from '../server/federation/protocol';
import { transferPlan } from '../shared/utils/federationPreview';
import { MAX_BATCH_BYTES } from '../shared/utils/federationLimits';

const hashes = Array.from({length:PAGE},(_,i) => i.toString(16).padStart(40,'0'));
const page = {
  hashes, epochs:[], withdrawn:[],
  manifest:{after:'',count:PAGE,versions:hashes.map(()=>BASELINE),more:true},
};
const now = 123456;
const { window } = readWindow(page,'',null,now);

describe('bounded inventory and restart', () => {
  it('retains the first unhandled descriptor and only moves past a full window when all are handled', () => {
    const plan = advanceWindow(window,new Set([hashes[0]!,hashes[2]!]));
    expect(plan.cursor).toBe(hashes[0]);
    expect(plan.inventoryPage?.items[0]?.hash).toBe(hashes[1]);
    expect(advanceWindow(window,new Set(hashes))).toEqual({cursor:hashes.at(-1),inventoryPage:null});
    expect(advanceWindow({...window,more:false},new Set(hashes))).toEqual({cursor:'',inventoryPage:null});
    expect(advanceWindow(window,new Set()).inventoryPage).toEqual(window);
  });
  it('discards an expired, malformed or misplaced suffix without advancing', () => {
    expect(resumeWindow(window,'',now+WINDOW_MS-1)).toEqual(window);
    expect(resumeWindow(window,'',now+WINDOW_MS)).toBeNull();
    expect(resumeWindow(window,hashes[1]!,now)).toBeNull();
    expect(resumeWindow({...window,items:[...window.items].reverse()},'',now)).toBeNull();
    expect(resumeWindow({...window,items:[]},'',now)).toBeNull();
  });
  it('refuses truncated, unordered and unsolicited pages and inconsistent version counts', () => {
    expect(() => readWindow({...page,hashes:hashes.slice(1)},'',null)).toThrow();
    expect(() => readWindow({...page,hashes:[...hashes].reverse()},'',null)).toThrow();
    expect(() => readWindow(page,'',window)).toThrow();
    expect(() => readWindow({...page,manifest:{...page.manifest,versions:[]}},'',null)).toThrow();
    expect(() => readWindow(page,hashes[0]!,null)).toThrow();
  });
  it('estimates receiver storage and ideal time from the limiting budget', () => {
    expect(transferPlan(0,0)).toEqual({bytes:0,minutes:0});
    expect(transferPlan(8,400)).toEqual({bytes:500+8*4096+MAX_BATCH_BYTES,minutes:0});
    expect(transferPlan(9,400).minutes).toBe(0.5);
    expect(transferPlan(3,MAX_BATCH_BYTES*3).minutes).toBe(1);
    expect(transferPlan(10000,500000).minutes).toBe(624.5);
  });
});
