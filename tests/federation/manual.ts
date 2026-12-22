// Run a single phase on the disposable lab clock without waiting for the
// periodic timer. Still exercise the real database lease and all commit checks.
import { eq } from 'drizzle-orm';
import type { db } from '../../server/db';
import { federationLinks as links } from '../../server/db/schema';
import { acquire, release } from '../../server/federation/lease';
import { checkPartner as verify, pull as receive, type Link, type Exchange } from '../../server/federation/catalog';
import type { Partner } from '../../server/federation/protocol';

export async function due(site: typeof db, id:string) {
  await site.update(links).set({nextCheckAt:null}).where(eq(links.id,id));
}

async function phase(site: typeof db, peer: Partner, link: Link, send: Exchange, checking: boolean) {
  await due(site,peer.id);
  const lease = await acquire(site,link);
  if (!lease) return false;
  try {
    return checking ? await verify(site,peer,lease,send) : await receive(site,peer,lease,send,()=>{});
  } finally { await release(site,lease); }
}

export const checkPartner = (site:typeof db, peer:Partner, link:Link, send:Exchange) => phase(site,peer,link,send,true);
export const pull = (site:typeof db, peer:Partner, link:Link, send:Exchange) => phase(site,peer,link,send,false);
