import { describe, it, expect } from 'vitest';
import { checkHandover } from './federation/v1/evidence';
import { allowed, digest, manifest, reduced } from './federation/v1/manifest';

const frozen=JSON.stringify(manifest,null,2);
function exercise() {
  const revisions=allowed.map(hash=>({hash,revision:digest(Buffer.from(hash))}));
  const site=(hashes:string[])=>({
    expected:hashes.length,recovered:hashes.length,privateAccounts:0,forbidden:0,
    objects:hashes.map(hash=>({...revisions.find(r=>r.hash===hash)!,
      sha256:manifest.objects.find(o=>o.hash===hash)!.torrentSHA256})),
  });
  const result={topology:'local',manifestSHA256:digest(Buffer.from(frozen)),revisions,
    D:site(allowed),E:site(allowed),subset:site(reduced),interim:site(reduced),
    originContactsAfterShutdown:0,extraTruncatedBytes:100,simulatedWaitMs:3_601_000,
    anomalies:{withdrawn:1,unmandated:1,missing:1,corrupt:1,manualRepairs:1,interrupted:1},
    members:{D:{seeders:1,leechers:0},E:{seeders:0,leechers:1}}};
  const released=['A','B','C','D','E'];
  const check=(input=frozen)=>{
    const bytes=Buffer.from(JSON.stringify(result));
    return checkHandover(input,bytes,{released,resultsSHA256:digest(bytes)});
  };
  return {result,check,released};
}

describe('operator handover evidence',()=>{
  it('requires all five cluster releases and the independent manifest',()=>{
    const {check,released}=exercise();
    expect(check()).toHaveLength(4);
    expect(()=>check('{}')).toThrow();
    released.pop();
    expect(()=>check()).toThrow();
  });
  it('rejects equal counts with a duplicate, a different revision or altered content',()=>{
    for(const name of ['D','E','interim','subset'] as const) {
      for(const field of ['hash','revision','sha256'] as const) {
        const {result,check}=exercise();
        const objects=result[name].objects;
        objects[0]![field]=objects[1]![field];
        expect(()=>check()).toThrow();
      }
    }
  });
  it('rejects imported accounts, calls to A and shared swarm counters',()=>{
    const a=exercise(),b=exercise(),c=exercise();
    a.result.E.privateAccounts=1;
    b.result.originContactsAfterShutdown=1;
    c.result.members.D.leechers=1;
    for(const {check} of [a,b,c]) expect(()=>check()).toThrow();
  });
});
