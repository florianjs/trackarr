import { z } from 'zod';
import type { db } from '../db';
import { checkPartner, pull, type Exchange, type Link } from './catalog';
import { auditCustody } from './protection';
import { acquire, release, LeaseExpired, Overloaded, type Failure } from './lease';
import { federationDisabled, InvalidPage, type Partner } from './protocol';

// No HTTP request holds a SQL transaction open. Both SQL writes and lease
// release require the current token, including on the error path.
export async function synchronize(database: typeof db, peer: Partner, target: Link,
  send: Exchange, invalidate: () => void, stopping = () => false) {
  if (federationDisabled() || target.id !== peer.id || stopping()) return;
  const lease = await acquire(database,target);
  if (!lease) return;
  let verified = false;
  let failure: Failure | undefined;
  let retryAfter: string | undefined;
  try {
    const started=Date.now();
    verified = await checkPartner(database,peer,lease,send);
    try {
      if (verified && !stopping() && lease.destination) await pull(database,peer,lease,send,invalidate);
    } finally {
      // Withdrawal acknowledgements still run while the object queue backs off.
      if (verified && !stopping() && Date.now()-started<25_000) {
        await auditCustody(database,peer,lease,send).catch(()=>{
          console.warn('[Federation] Custody check unavailable');
        });
      }
    }
  } catch (error) {
    if (error instanceof LeaseExpired) return;
    if (!verified) failure = 'canary';
    else if (error instanceof Overloaded) {
      failure = 'overload';
      retryAfter = error.retryAfter;
    } else if (error instanceof InvalidPage || error instanceof z.ZodError) failure = 'invalid';
    else failure = 'transfer';
  } finally {
    await release(database,lease,failure,retryAfter);
  }
}

// The first UI approval can arrive long after Nitro started.
export const federationScheduler: { wake?: () => void } = {};
