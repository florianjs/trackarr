import { describe, expect, it } from 'vitest';
import { advance, book, defaults, emptyLedger, finish, policySchema } from '../server/federation/capacity';
import { fitBatch } from '../server/federation/catalog';
import { MAX_RESPONSE, requestSchema } from '../server/federation/protocol';

const MiB=1024*1024;
const start=1_000_000;
const output={side:'output',id:'a',max:MAX_RESPONSE} as const;

describe('federated site capacity',()=>{
  it('rejects unknown, negative, fractional or unbounded limits',()=>{
    for (const change of [{input:-1},{parallel:0},{parallel:5},{peer:0.1},{disk:Infinity},{other:0}]) {
      expect(policySchema.safeParse({...defaults,...change}).success).toBe(false);
    }
    const get={action:'get',hashes:['a'.repeat(40)]};
    for (const maxBytes of [0,1023,MAX_RESPONSE+1,1.5]) expect(requestSchema.safeParse({...get,maxBytes}).success).toBe(false);
    expect(requestSchema.parse({...get,maxBytes:4096})).toMatchObject({maxBytes:4096});
  });
  it('reserves bytes before work, shares parallel slots and releases only unused capacity',()=>{
    const s=emptyLedger(start);
    const first=book(s,defaults,output).ticket!;
    expect(book(s,defaults,{...output,id:'b'}).ticket).toBeUndefined();
    expect(book(s,{...defaults,parallel:1},{...output,side:'input'}).ticket).toBeUndefined();
    expect(finish(s,first.token,MiB,700000)).toBe(true);
    expect(finish(s,first.token,0,0)).toBe(false);
    advance(s,defaults,start+1000);
    expect(book(s,defaults,{...output,id:'b'}).ticket?.bytes).toBe(MAX_RESPONSE);
    expect(s.output.bytes).toBe(MiB);
  });
  it('lets an idle peer borrow the site rate and yields to a waiting smaller stream',()=>{
    const s=emptyLedger(start);
    const burst=book(s,defaults,output).ticket!;
    const b={...output,id:'b'};
    expect(book(s,defaults,b).retry).toBeGreaterThan(0);
    finish(s,burst.token,MAX_RESPONSE,0);
    advance(s,defaults,start+14000);
    expect(book(s,defaults,output).ticket).toBeUndefined();
    const next=book(s,defaults,b).ticket!;
    expect(next.bytes).toBe(MAX_RESPONSE);
    finish(s,next.token,MAX_RESPONSE,0);
    advance(s,defaults,start+28000);
    expect(book(s,defaults,output).ticket?.bytes).toBe(MAX_RESPONSE);
  });
  it('releases a full input reservation after a tiny response and gives the waiting site priority',()=>{
    const state=emptyLedger(start);
    const first={side:'input',id:'b',max:MAX_RESPONSE} as const;
    const second={...first,id:'c'};
    const ticket=book(state,defaults,first).ticket!;
    expect(ticket.bytes).toBe(MAX_RESPONSE);
    expect(book(state,defaults,second).retry).toBe(1);
    expect(finish(state,ticket.token,320,113)).toBe(true);
    advance(state,defaults,start+1000);
    expect(state.input.bytes).toBe(320);
    expect(book(state,defaults,first).ticket).toBeUndefined();
    expect(book(state,defaults,second).ticket?.bytes).toBe(MAX_RESPONSE);
  });
  it('charges expired work once and ignores stale completions and backwards time',()=>{
    const s=emptyLedger(start);
    const first=book(s,defaults,output).ticket!;
    advance(s,defaults,start+45000);
    advance(s,defaults,start);
    expect(s.output.errors).toBe(1);
    expect(finish(s,first.token,1,1)).toBe(false);
    expect(book(s,defaults,output).ticket).toBeUndefined();
    advance(s,defaults,start+46000);
    expect(book(s,defaults,output).ticket?.bytes).toBe(512*1024);
  });
  it('uses the smallest site, peer and manual allocation, including zero',()=>{
    for (const field of ['peer','output','restore']) {
      const s=emptyLedger(start);
      expect(book(s,{...defaults,[field]:0},{...output,manual:true,max:2000}).ticket).toBeUndefined();
    }
    const s=emptyLedger(start);
    const q={...output,manual:true,max:MiB};
    for (let i=0;i<2;i++) finish(s,book(s,defaults,q).ticket!.token,MiB,MiB);
    expect(book(s,defaults,q).retry).toBe(4);
    expect(book(s,defaults,{...output,id:'b'}).ticket?.bytes).toBe(5*MiB);
  });
  it('does not strand the site budget behind a depleted peer allocation',()=>{
    const s=emptyLedger(start);
    const p={...defaults,output:1024,peer:1};
    const grant=book(s,p,output).ticket!;
    finish(s,grant.token,grant.bytes,0,false,MAX_RESPONSE);
    advance(s,p,start+7000);
    const other=book(s,p,{...output,id:'b'}).ticket!;
    expect(other.bytes).toBe(MAX_RESPONSE-7*1024);
  });
  it('fits a contiguous prefix by actual JSON size including separators and base64',()=>{
    const rows=[{hash:'a',data:'YQ=='},{hash:'b',data:'YWJj'},{hash:'c',data:null}];
    const bytes=Buffer.byteLength(JSON.stringify(rows.slice(0,2)));
    expect(fitBatch(rows,bytes)).toEqual({items:rows.slice(0,2),bytes,useful:4,needed:0});
    expect(fitBatch(rows,bytes-1).items).toHaveLength(1);
    expect(fitBatch(rows,2).needed).toBe(Buffer.byteLength(JSON.stringify(rows.slice(0,1))));
  });
  it('respects the site bound over every sampled window for competing links',()=>{
    const s=emptyLedger(start);
    const p={...defaults,output:32,peer:320};
    const samples=[0];
    for (let i=1;i<=180;i++) {
      advance(s,p,start+1000*i);
      for (const id of ['one','two','three']) {
        const grant=book(s,p,{...output,id,max:256*1024}).ticket;
        if (grant) finish(s,grant.token,grant.bytes,0);
      }
      for (const [j,total] of samples.entries()) expect(s.output.bytes-total).toBeLessThanOrEqual(MAX_RESPONSE+(i-j)*32768);
      samples.push(s.output.bytes);
    }
    expect(s.output.streams.every(f=>f.served>0)).toBe(true);
  });
});
