import assert from 'node:assert/strict';
import { eq } from 'drizzle-orm';
import type { db } from '../../server/db';
import { federationLinks as links, federationPeerChoices as choices, torrents, users } from '../../server/db/schema';
import { changePolicy } from '../../server/federation/management';
import { compatible, changePeerScope, peerChoices, previewEligibility } from '../../server/federation/peerConsent';
import { serve } from '../../server/federation/catalog';
import { issue, authentic, type Partner, type Query } from '../../server/federation/protocol';
import { pilotNotice } from '../../shared/utils/peerConsent';

type Database=typeof db;
export async function consentMatrix(a:Database,b:Database,ba:Partner,ab:Partner,cb:Partner,hash:string,pending:string,
  addThirdSite?:()=>Promise<void>,categoryId='music') {
  const guest='pilot-reader';
  const user=eq(users.id,guest);
  for (const site of [a,b]) await site.insert(users).values({id:guest,username:guest,passkey:'pilot-private'});
  const open=async (site:Database,peer:Partner)=>{
    const [link]=await site.select().from(links).where(eq(links.id,peer.id));
    const cmd={action:'open' as const,linkId:peer.id,generation:link!.generation,categoryId,confirm:true as const};
    assert.equal(await changePeerScope(site,[peer],{...cmd,categoryId:'unrelated'}),false);
    assert(await changePeerScope(site,[peer],cmd));
    assert(!await changePeerScope(site,[peer],cmd));
    const options=await peerChoices(site,[peer],guest,{action:'list'});
    const scope=options?.find(o=>o.partner===peer.host)?.scope;
    assert(scope && !JSON.stringify(options).includes('pilot-private'));
    return scope;
  };
  const join=(site:Database,peer:Partner,scope:string)=>peerChoices(site,[peer],guest,
    {action:'join',scope,notice:pilotNotice,confirm:true});
  const seed=()=>previewEligibility(a,ba,{userId:guest,hash,role:'seed',accepted:true});
  const leech=()=>previewEligibility(b,ab,{userId:guest,hash,role:'leech',accepted:true});
  assert.deepEqual(await peerChoices(a,[ba],guest,{action:'list'}),[]);
  assert.equal(await seed(),null);
  const capture=async (query:Query)=>{
    const wire=issue(ab,query);
    assert(authentic(ba,wire));
    const reply=await serve(a,ba.id,wire.query);
    assert(reply);
    return JSON.stringify([wire.query,reply]);
  };
  const page={action:'list' as const,after:'',check:[hash],versioned:true as const};
  const get={action:'get' as const,hashes:[hash],versioned:true as const};
  const before=[await capture(page),await capture(get)];
  const aScope=await open(a,ba);
  const bScope=await open(b,ab);
  assert.equal(await seed(),null);
  const joined=await join(a,ba,aScope);
  assert(joined?.[0]?.choice);
  assert(!compatible(await leech(),await seed()));
  assert(await join(b,ab,bScope));
  const left=await seed(),right=await leech();
  assert(left && right && compatible(left,right) && compatible(right,left));
  const after=[await capture(page),await capture(get)];
  assert.deepEqual(after,before);
  for (const body of after) {
    for (const value of [guest,'pilot-private',joined[0].choice,aScope,ba.address,'"ip"','"port"','"peers"']) {
      assert(!body.includes(value));
    }
  }
  assert.equal(await previewEligibility(a,ba,{userId:'owner',hash,role:'seed',accepted:true}),null);
  assert.equal(await previewEligibility(b,ab,{userId:guest,hash:pending,role:'leech',accepted:true}),null);
  assert.equal(await previewEligibility(a,ba,{userId:guest,hash,role:'seed',accepted:false}),null);
  await addThirdSite?.();
  const cScope=await open(b,cb);
  assert.equal(await join(b,cb,cScope),null);
  assert.equal(await previewEligibility(b,cb,{userId:guest,hash,role:'leech',accepted:true}),null);
  assert(compatible(await leech(),await seed()));
  const local=eq(torrents.infoHash,hash);
  await b.update(torrents).set({isApproved:false}).where(local);
  assert.equal(await leech(),null);
  await b.update(torrents).set({isApproved:true}).where(local);
  // An unchanged save keeps the agreement, and with it every member's choice.
  const [saved]=await a.select().from(links).where(eq(links.id,ba.id));
  assert.equal(await changePolicy(a,[ba],{action:'activate',id:ba.id,generation:saved!.generation,
    exports:[...saved!.exports].reverse(),destination:saved!.destination}),false);
  assert.equal((await a.select().from(links).where(eq(links.id,ba.id)))[0]!.generation,saved!.generation);
  await peerChoices(a,[],'owner',{action:'leave',choice:joined[0].choice});
  assert(await seed());
  await peerChoices(a,[],guest,{action:'leave',choice:joined[0].choice});
  assert.equal(await seed(),null);
  assert(!compatible(left,right,left.checked+30_000));
  assert(await join(a,ba,aScope));
  await a.update(choices).set({expiresAt:new Date(0)}).where(eq(choices.userId,guest));
  assert.equal(await seed(),null);
  for (const values of [{passkey:'new-private'},{isBanned:true},{ipHold:true},{paymentPending:true},{roleId:'new-role'}]) {
    assert(await join(a,ba,aScope));
    await a.update(users).set(values).where(user);
    await a.update(users).set({isBanned:false,ipHold:false,paymentPending:false}).where(user);
    assert.equal(await seed(),null);
  }
  assert(await join(a,ba,aScope));
  assert(await changePeerScope(a,[],{action:'close',linkId:ba.id,scope:aScope}));
  assert.equal(await seed(),null);
  assert.equal(await join(a,ba,aScope),null);
  assert(await changePeerScope(b,[],{action:'close',linkId:ab.id,scope:bScope}));
  assert(await changePeerScope(b,[],{action:'close',linkId:cb.id,scope:cScope}));
  for (const site of [a,b]) await site.delete(users).where(user);
  console.log('OK bilateral pilot, no implicit uploader or third site, moderation, revocation, expiry, holds and rotation');
}
