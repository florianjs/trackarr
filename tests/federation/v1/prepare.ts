// The only process that holds A's credentials. It must exit before D/E start.
import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { eq } from 'drizzle-orm';
import bencode from 'bencode';
import * as schema from '../../../server/db/schema';
import { changePolicy } from '../../../server/federation/management';
import { locked, serve } from '../../../server/federation/catalog';
import { grantSchema } from '../../../server/federation/successionProof';
import { answerChallenge, auditCustody, progress } from '../../../server/federation/protection';
import { acquire, release } from '../../../server/federation/lease';
import { checkPartner, pull, due } from '../manual';
import { ab, ac, ba, ca, allowed, connect, hashes, samples } from './fixture';

const a=connect('A',process.env.A_URL!);
const b=connect('B',process.env.B_URL!,process.env.B_KEY);
const c=connect('C',process.env.C_URL!,process.env.C_KEY);
try {
  const [pin,kb,kc]=await Promise.all([a,b,c].map(s=>s.initialize()));
  const owner='PRIVATE-ADMIN';
  await a.site.insert(schema.users).values({id:owner,username:owner,passkey:'PRIVATE-PASSKEY',isAdmin:true,
    uploaded:921368,downloaded:875});
  await a.site.insert(schema.torrents).values(samples.map(({hash,info},i)=>({
    id:'PRIVATE'+i,infoHash:hash,torrentData:Buffer.from(bencode.encode({info,comment:'PRIVATE',
      announce:'https://a.example/PRIVATE-PASSKEY'})),name:'PRIVATE title '+i,categoryId:'lab',size:info.length,
    uploaderId:owner,isApproved:true,
  })));
  const pairs=[[b,ab!,ba!],[c,ac!,ca!]] as const;
  for (const [keeper,outgoing,incoming] of pairs) {
    for (const [s,peer] of [[a,outgoing],[keeper,incoming]] as const) {
      assert.notEqual(await changePolicy(s.site,[peer],{action:'activate',id:peer.id,generation:null,
        exports:s===a?['lab']:[],destination:s===a?null:'lab'}),null);
    }
    assert(await checkPartner(a.site,outgoing,await a.current(outgoing.id),(_,q)=>serve(keeper.site,incoming.id,q)));
    assert(await checkPartner(keeper.site,incoming,await keeper.current(incoming.id),(_,q)=>serve(a.site,outgoing.id,q)));
    assert(await pull(keeper.site,incoming,await keeper.current(incoming.id),(_,q)=>serve(a.site,outgoing.id,q)));
    const copies=await keeper.site.update(schema.torrents).set({isApproved:true}).returning({hash:schema.torrents.infoHash});
    assert.equal(copies.length,samples.length);
    console.log(keeper.name,'ready with',copies.length,'private v1 listings');
  }
  async function protect(selection:string[]) {
    const grant=grantSchema.parse((await a.run({action:'issue',hashes:selection,keepers:[kb,kc],links:[ab!.id,ac!.id],
      groups:[{operator:'lab-b',zone:'west'},{operator:'lab-c',zone:'east'}],days:2,waitHours:1,confirm:true})).artifact);
    const id=grant.body.id;
    for (const [slot,[keeper,outgoing,incoming]] of pairs.entries()) {
      const result=await keeper.run({action:'hold',grant,pin,link:incoming.id,confirm:true});
      assert(result.report?.every(row=>row.reason==='eligible'));
      await due(a.site,outgoing.id);
      await a.site.update(schema.federationWatches).set({due:new Date(0)}).where(eq(schema.federationWatches.id,id+':'+slot));
      const lease=await acquire(a.site,await a.current(outgoing.id));
      assert(lease);
      try {
        await auditCustody(a.site,outgoing,lease,async(_,q)=>{
          assert(q.action==='custody' && q.id===id);
          return answerChallenge(keeper.site,keeper.key,incoming.id,q);
        });
      } finally { await release(a.site,lease); }
    }
    const report=await locked(a.site,tx=>progress(tx,id));
    assert(report.results.every(row=>row.state==='verified' && row.copies===2 && row.confirmed));
    return {id,revisions:report.results.map(row=>({hash:row.hash,revision:row.revision,confirmed:row.confirmed}))};
  }
  const main=await protect(allowed);
  const recalled=await protect([hashes[4]!]);
  const staleCanary=await serve(a.site,ab!.id,{action:'canary'});
  writeFileSync(process.argv[2]!,JSON.stringify({pin,kb,kc,main,recalled,staleCanary}),{mode:0o600});
  console.log('Both mandates verified. Origin process exiting.');
} finally {
  await Promise.all([a,b,c].map(s=>s.client.end()));
}
