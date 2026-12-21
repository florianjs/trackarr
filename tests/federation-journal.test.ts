import { describe, expect, it } from 'vitest';
import { BASELINE, PAGE, batchSchema, pageSchema, requestSchema, withdrawals } from '../server/federation/protocol';

const hash = 'a'.repeat(40);
const epoch = 'fd6d5bdc-5017-4114-b155-b15ffebad365';
const check = [{hash,epoch}];
const page = { hashes:[hash], withdrawn:[], epochs:[epoch] };

describe('catalogue offer continuity', () => {
  it('distinguishes cosmetic changes from a withdrawal followed by a new offer', () => {
    expect(withdrawals(check,page)).toEqual([]);
    expect(withdrawals(check,{...page,epochs:[BASELINE]})).toEqual([hash]);
    expect(withdrawals(check,{hashes:[],withdrawn:[hash],epochs:[null]})).toEqual([hash]);
  });
  it('preserves pre-upgrade sources until a real break in continuity', () => {
    const old = [{hash,epoch:null}];
    expect(withdrawals(old,pageSchema.parse({...page,epochs:[BASELINE]}))).toEqual([]);
    expect(withdrawals(old,page)).toEqual([hash]);
  });
  it('rejects uncertain or contradictory withdrawals before changing the local catalogue', () => {
    for (const invalid of [
      {...page,epochs:[]}, {...page,withdrawn:[hash]}, {...page,epochs:[null]},
      {...page,hashes:[],withdrawn:[hash]}, {...page,withdrawn:['b'.repeat(40)]},
      {hashes:[],withdrawn:[hash,hash],epochs:[null]},
    ]) expect(() => withdrawals(check,invalid)).toThrow();
  });
  it('requires bounded, versioned responses and rejects malformed epochs', () => {
    expect(requestSchema.safeParse({action:'list',after:'',check:[hash],versioned:true}).success).toBe(true);
    expect(pageSchema.safeParse({...page,epochs:Array(PAGE+1).fill(epoch)}).success).toBe(false);
    expect(pageSchema.safeParse({hashes:[],withdrawn:[]}).success).toBe(false);
    expect(batchSchema.safeParse([{hash,data:'opaque',epoch:'broken'}]).success).toBe(false);
    expect(batchSchema.safeParse([{hash,data:null,epoch:null}]).success).toBe(true);
  });
});
