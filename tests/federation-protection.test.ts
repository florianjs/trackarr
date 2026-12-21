import { randomBytes, randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { requestSchema, issue, envelope, authentic, parsePartners } from '../server/federation/protocol';
import { FRESH, independent, verifyReceipt } from '../server/federation/receipts';
import { attest, checksum, fingerprint, grantSchema, newSiteKey, openSite, verifyGrant } from '../server/federation/successionProof';

function identity() {
  const secret=randomBytes(32).toString('hex');
  return openSite(newSiteKey(secret),secret);
}
const a=identity(),b=identity(),c=identity();
const now=Date.now();
const hash='1'.repeat(40);
const grant=grantSchema.parse(attest(a,'mandate',{
  kind:'private-v1-local-only',id:randomUUID(),origin:a.publicKey,keepers:[b.publicKey,c.publicKey],
  created:now-1000,until:now+2*FRESH,waitHours:1,
  items:[{hash,digest:checksum('data'),epochs:[randomUUID(),randomUUID()]}],
}));
const challenge=randomUUID();
const body={challenge,grant:fingerprint(grant),keeper:b.publicKey,scope:'mandate',checked:now,hashes:[hash],withdrawn:false};
const receipt=attest(b,'receipt',body);
const check=(input:unknown,time=now)=>verifyReceipt(input,grant,'mandate',0,challenge,time);

describe('custody receipts',()=>{
  it('requires the named custodian and the exact challenge and grant',()=>{
    expect(check(receipt).body.hashes).toEqual([hash]);
    expect(()=>check(attest(c,'receipt',body))).toThrow();
    expect(()=>check(attest(b,'receipt',{...body,challenge:randomUUID()}))).toThrow();
    expect(()=>check(attest(b,'receipt',{...body,grant:checksum('other')}))).toThrow();
    expect(()=>verifyReceipt(receipt,grant,'mandate',1,challenge,now)).toThrow();
  });
  it('separates sealed storage from succession and authenticates empty loss reports',()=>{
    expect(()=>verifyReceipt(receipt,grant,'storage',0,challenge,now)).toThrow();
    expect(()=>verifyGrant(grant,a.publicKey,'storage')).toThrow();
    expect(()=>check({...receipt,body:{...body,hashes:[]}})).toThrow();
    expect(check(attest(b,'receipt',{...body,hashes:[]})).body.hashes).toEqual([]);
  });
  it('rejects unknown, duplicate or simultaneously withdrawn copies',()=>{
    for (const change of [{hashes:['2'.repeat(40)]},{hashes:[hash,hash]},{withdrawn:true}]) {
      expect(()=>check(attest(b,'receipt',{...body,...change}))).toThrow();
    }
  });
  it('expires at the boundary, rejects a future check and distinguishes a withdrawal',()=>{
    expect(check(receipt,now+FRESH-1)).toBeTruthy();
    expect(()=>check(receipt,now+FRESH)).toThrow();
    expect(()=>check(receipt,now-60001)).toThrow();
    expect(check(attest(b,'receipt',{...body,withdrawn:true,hashes:[]})).body.withdrawn).toBe(true);
  });
  it('never counts one operator, zone or channel twice',()=>{
    const first={linkId:'b',operator:'one',zone:'east'};
    const second={linkId:'c',operator:'two',zone:'west'};
    expect(independent([first,second])).toBe(true);
    for (const change of [{linkId:'b'},{operator:'one'},{zone:'east'},{zone:''}]) {
      expect(independent([first,{...second,...change}])).toBe(false);
    }
  });
  it('preserves authenticated wire order and bounds revocation requests',()=>{
    const [peer]=parsePartners('b.example@8.8.8.8@'+'ab'.repeat(32));
    const q=requestSchema.parse({action:'custody',id:grant.body.id,challenge,withdrawal:'signed'});
    expect(authentic(peer!,envelope.parse(JSON.parse(JSON.stringify(issue(peer!,q)))))).toBe(true);
    expect(requestSchema.safeParse({...q,withdrawal:'x'.repeat(1201)}).success).toBe(false);
  });
});
