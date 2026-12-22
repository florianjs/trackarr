import { db } from '../../db';
import { redis } from '../../redis/client';
import { claim } from '../../redis/claim';
import { authentic, envelope, INTERVAL, partners, responseProof, federationDisabled } from '../../federation/protocol';
import { incomingPeer } from '../../federation/pairing';
import { answerChallenge } from '../../federation/protection';
import { Overloaded } from '../../federation/lease';
import { serve } from '../../federation/catalog';

export default defineEventHandler(async event => {
  const unavailable = () => createError({ statusCode: 404, message: 'Not found' });
  const size = Number(getHeader(event, 'content-length'));
  if (federationDisabled() || !Number.isInteger(size) || size <= 0 || size > 8192) throw unavailable();
  const parsed = envelope.safeParse(await readBody(event));
  if (!parsed.success) throw unavailable();
  const message = parsed.data;
  const manual = partners();
  const configured = manual.find(p => p.channel === message.channel);
  const peer = configured ?? await incomingPeer(db, useRuntimeConfig().appSecret, message.channel);
  if (!configured && peer && manual.some(p => p.host === peer.host)) throw unavailable();
  if (!peer || !authentic(peer, message)) throw unavailable();

  // Shared by all Nuxt processes. One bounded inventory + one object batch
  // per channel per window. Failure to reserve never grants a free transfer.
  const key = 'federation:in:' + peer.id + ':';
  let allowed: boolean;
  try {
    allowed = await claim(redis, key + message.query.action, INTERVAL / 2) &&
      await claim(redis, key + message.nonce, 125_000);
  } catch {
    // Never serve a request if nonce protection is unavailable.
    setHeader(event, 'retry-after', INTERVAL / 1000);
    throw createError({ statusCode:503, message:'Temporarily unavailable' });
  }
  if (!allowed) {
    setHeader(event, 'retry-after', Math.ceil(INTERVAL / 2000));
    throw createError({ statusCode: 429 });
  }
  const result = message.query.action === 'custody'
    ? await answerChallenge(db,useRuntimeConfig().appSecret,peer.id,message.query).catch(()=>null)
    : await serve(db, peer.id, message.query).catch(error=>{
      if (!(error instanceof Overloaded)) throw error;
      setHeader(event,'retry-after',Number(error.retryAfter) || 30);
      throw createError({statusCode:429,message:'Federation capacity busy'});
    });
  if (!result) throw unavailable();
  const body = JSON.stringify(result);
  setHeader(event, 'content-type', 'application/json');
  setHeader(event, 'x-trackarr-proof', responseProof(peer, message.nonce, body));
  return body;
});
