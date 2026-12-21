import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { eq } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/postgres-js';
import bencode from 'bencode';
import postgres from 'postgres';
import * as schema from '../../../server/db/schema';
import { succession, successionSchema } from '../../../server/federation/succession';
import { parsePartners } from '../../../server/federation/protocol';
import { secret, type Name } from './cluster';

// Independent oracle: generate the expected bytes before any uploads and
// without the application's normalizer, catalogue or recovery functions.
export const digest=(data:Uint8Array)=>createHash('sha256').update(data).digest('hex');
export const samples=Array.from({length:6},(_,i)=>{
  const payload=Buffer.from('test payload '+i);
  const info={name:'v1-sample-'+i+'.bin',private:1,length:payload.length,'piece length':16384,
    pieces:createHash('sha1').update(payload).digest()};
  const raw=Buffer.from(bencode.encode(info));
  const hash=createHash('sha1').update(raw).digest('hex');
  const bytes=Buffer.from(bencode.encode({info}));
  return {hash,info,bytes,expected:{hash,infoSHA256:digest(raw),torrentSHA256:digest(bytes),size:bytes.length}};
});
export const hashes=samples.map(item=>item.hash);
export const allowed=hashes.slice(0,4);
export const reduced=[allowed[0]!,allowed[2]!];
export const manifest={objects:samples.map(item=>item.expected),allowed,reduced,
  withdrawn:hashes[4],outsideMandate:hashes[5]};
export const [ab,ac]=parsePartners('b.example@8.8.8.8@'+'ab'.repeat(32)+',c.example@8.8.8.8@'+'ac'.repeat(32));
export const [ba]=parsePartners('a.example@8.8.8.8@'+'ab'.repeat(32));
export const [ca]=parsePartners('a.example@8.8.8.8@'+'ac'.repeat(32));

export function connect(name:Name,url:string,key=secret()) {
  assert.match(url,/^postgres:\/\/postgres:[a-f0-9]{48}@127\.0\.0\.1:\d+\/rehearsal$/);
  const client=postgres(url,{onnotice:()=>{},max:5,connect_timeout:6});
  const site=drizzle(client,{schema});
  const run=(cmd:unknown)=>succession(site,key,successionSchema.parse(JSON.parse(JSON.stringify(cmd))));
  const current=async (id:string)=>(await site.select().from(schema.federationLinks).where(eq(schema.federationLinks.id,id)))[0]!;
  async function initialize() {
    await site.insert(schema.categories).values({id:'lab',name:'Lab '+name,slug:'lab'});
    await site.insert(schema.settings).values({key:'warrant_canary',value:JSON.stringify({
      epoch:randomUUID(),statement:'Lab '+name,publishedAt:new Date().toISOString(),validDays:5,
    })});
    const result=await run({action:'identity'});
    assert(result.publicKey && !result.ids?.length);
    return result.publicKey;
  }
  return {name,url,key,client,site,run,current,initialize};
}
export type Site=ReturnType<typeof connect>;
