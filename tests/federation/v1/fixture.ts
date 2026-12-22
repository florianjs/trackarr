import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { eq } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/postgres-js';
import postgres from 'postgres';
import * as schema from '../../../server/db/schema';
import { succession, successionSchema } from '../../../server/federation/succession';
import { parsePartners } from '../../../server/federation/protocol';
import { secret, type Name } from './cluster';

export { digest, samples, hashes, allowed, reduced, manifest } from './manifest';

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
