import { describe, expect, it } from 'vitest';
import { parseReport } from '../server/utils/preservation';

const now=Date.UTC(2026,11,22,10);
const hash='a'.repeat(40);

describe('private quota report',()=>{
  const proof={hash,size:10,volume:'a',checked:now-60000,expires:now+60000};
  const volumes=[{id:'a',used:10,quota:1000,rate:1024,status:'ready'}];
  const report={at:now,volumes,proofs:[proof]};
  it('never counts a replayed, expired or ambiguous attestation',()=>{
    expect(parseReport(report,now).entries[hash]?.count).toBe(1);
    expect(parseReport(report,now+60000).entries).toEqual({});
    expect(parseReport({...report,proofs:[proof,proof]},now).volumes).toBeNull();
    expect(parseReport({...report,proofs:[{...proof,checked:now-86400000}]},now).entries).toEqual({});
    expect(parseReport({...report,proofs:[{...proof,volume:'b'}]},now).entries).toEqual({});
  });
  it('fails closed on stale, future or unsanitized input',()=>{
    expect(parseReport(report,now+150001).volumes).toBeNull();
    expect(parseReport(report,now-1).volumes).toBeNull();
    expect(parseReport({...report,volumes:[{...volumes[0],root:'/private'}]},now).volumes).toBeNull();
    expect(parseReport({...report,volumes:[{...volumes[0],status:'offline'}]},now).entries).toEqual({});
  });
});
