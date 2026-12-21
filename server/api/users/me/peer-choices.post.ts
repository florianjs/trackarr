import { db, schema } from '../../../db';
import { choiceCommand, peerChoices } from '../../../federation/peerConsent';
import { loadPeers } from '../../../federation/pairing';
import { federationDisabled, partners, type Partner } from '../../../federation/protocol';
import { requireAuthSession } from '../../../utils/adminAuth';
import { isDemoMode } from '../../../utils/demo';
import { rateLimit, RATE_LIMITS } from '../../../utils/rateLimit';
import { validateBody } from '../../../utils/schemas';

export default defineEventHandler(async event=>{
  const {user}=await requireAuthSession(event);
  setHeader(event,'cache-control','private, no-store');
  if (isDemoMode()) throw createError({statusCode:404});
  const cmd=await validateBody(event,choiceCommand);
  // Reserving a withdrawal must not compete with uploads or admin actions.
  await rateLimit(event,cmd.action==='list'?RATE_LIMITS.public:{...RATE_LIMITS.mutation,prefix:'peer-'+cmd.action});
  if (cmd.action==='list') {
    const [scope]=await db.select({id:schema.federationPeerScopes.id}).from(schema.federationPeerScopes).limit(1);
    if (!scope) return [];
  }
  let peers:Partner[]=[];
  if (!federationDisabled()) {
    try { peers=(await loadPeers(db,useRuntimeConfig().appSecret,partners())).peers; }
    catch { /* Invalid configuration must not block withdrawal. */ }
  }
  const options=await peerChoices(db,peers,user.id,cmd);
  if (!options) throw createError({statusCode:409});
  return options;
});
