import { randomBytes, randomUUID } from 'node:crypto';
import { describe, it, expect } from 'vitest';
import {
  attest, checksum, fingerprint, grantSchema, HOUR, newSiteKey, openSite, pack, packetSchema, unpack,
  MAX_BYTES, verifyBoth, verifyDecision, verifyGrant, verifyLead, verifyNotice, type Proofs,
} from '../server/federation/successionProof';
import { successionSchema } from '../server/federation/succession';

function site() {
  const secret=randomBytes(32).toString('hex');
  return openSite(newSiteKey(secret),secret);
}
const a=site(),b=site(),c=site(),d=site(),e=site();
const now=Date.now();
const hash='b'.repeat(40);
const grant=grantSchema.parse(attest(a,'mandate',{
  kind:'private-v1-local-only',id:randomUUID(),origin:a.publicKey,keepers:[b.publicKey,c.publicKey],
  created:now-2*HOUR,until:now+2*HOUR,waitHours:1,
  items:[{hash,digest:checksum('private fixture'),epochs:[randomUUID(),randomUUID()]}],
}));
const decision={grant:fingerprint(grant),targets:[d.publicKey,e.publicKey] as [string,string],hashes:[hash]};
const approve=(keeper:typeof b,choice=decision)=>attest(keeper,'approval',{
  decision:choice,keeper:keeper.publicKey,incident:now-2*HOUR,issued:now,until:now+HOUR,
});
const approvals:Proofs=[approve(b),approve(c)];

describe('offline succession documents',()=>{
  it('pins the origin key, the cooling period and both offer versions',()=>{
    verifyGrant(grant,a.publicKey);
    expect(()=>verifyGrant(grant,d.publicKey)).toThrow();
    expect(()=>verifyGrant({...grant,body:{...grant.body,waitHours:12}},a.publicKey)).toThrow();
    expect(()=>verifyGrant({...grant,body:{...grant.body,items:[]}},a.publicKey)).toThrow();
  });
  it('rejects shared keys, duplicate votes, disputed selections and late approvals',()=>{
    expect(()=>verifyBoth(grant,[approvals[0],approve(b)],now)).toThrow();
    expect(()=>verifyBoth(grant,[approvals[0],approve(c,{...decision,targets:[e.publicKey,d.publicKey]})],now)).toThrow();
    expect(()=>verifyDecision(grant,{...decision,targets:[b.publicKey,d.publicKey]})).toThrow();
    expect(()=>verifyDecision(grant,{...decision,hashes:['c'.repeat(40)]})).toThrow();
    expect(()=>verifyBoth(grant,approvals,now+HOUR)).toThrow();
    expect(()=>verifyBoth(grant,approvals,now-1)).toThrow();
  });
  it('opens a serialized shipment only for the selected site',()=>{
    const shipment=pack(b,decision,d.publicKey,[hash],[Buffer.from('private fixture').toString('base64')]);
    const packet=packetSchema.parse(JSON.parse(JSON.stringify({grant,approvals,shipment})));
    expect(unpack(d,packet,a.publicKey,now).objects[0].bytes.toString()).toBe('private fixture');
    expect(()=>unpack(e,packet,a.publicKey,now)).toThrow();
    packet.shipment.body.sealed+='x';
    expect(()=>unpack(d,packet,a.publicKey,now)).toThrow();
  });
  it('accepts the largest allowed payload, in one release or eight, and nothing much larger',()=>{
    for (const parts of [1,8]) {
      const data=Array.from({length:parts},()=>Buffer.alloc(MAX_BYTES/parts,7).toString('base64'));
      const hashes=data.map((_,i)=>String(i).repeat(40));
      const shipment=pack(b,{...decision,hashes},d.publicKey,hashes,data);
      expect(packetSchema.shape.shipment.safeParse(shipment).success).toBe(true);
    }
    const large=pack(b,decision,d.publicKey,[hash],[Buffer.alloc(MAX_BYTES+1024).toString('base64')]);
    expect(packetSchema.shape.shipment.safeParse(large).success).toBe(false);
  });
  it('lets only the keeper with the higher key follow a valid choice of the other',()=>{
    const [low,high]=b.publicKey<c.publicKey?[b,c]:[c,b];
    expect(verifyLead(grant,approve(low),high.publicKey,now)).toEqual(decision);
    expect(()=>verifyLead(grant,approve(high),low.publicKey,now)).toThrow();
    expect(()=>verifyLead(grant,approve(low),low.publicKey,now)).toThrow();
    expect(()=>verifyLead(grant,approve(low),d.publicKey,now)).toThrow();
    expect(()=>verifyLead(grant,approve(low),high.publicKey,now+HOUR)).toThrow();
    expect(()=>verifyLead(grant,{...approve(low),signature:approve(high).signature},high.publicKey,now)).toThrow();
  });
  it('only accepts withdrawals from the origin or a named custodian',()=>{
    const notice=(s:typeof b)=>attest(s,'withdrawal',{grant:fingerprint(grant),by:s.publicKey,action:'withdraw' as const});
    for (const signer of [a,b,c]) verifyNotice(grant,notice(signer));
    expect(()=>verifyNotice(grant,notice(d))).toThrow();
  });
  it('requires explicit consent and rejects unrelated fields or unlimited batches',()=>{
    const cmd={action:'approve',id:grant.body.id,targets:decision.targets,hashes:[hash]};
    expect(successionSchema.safeParse(cmd).success).toBe(false);
    expect(successionSchema.safeParse({...cmd,confirm:true,passkey:'hidden'}).success).toBe(false);
    expect(successionSchema.safeParse({...cmd,confirm:true,hashes:Array(9).fill(hash)}).success).toBe(false);
    expect(successionSchema.safeParse({...cmd,confirm:true}).success).toBe(true);
  });
});
