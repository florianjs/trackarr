import { db } from '../../../db';
import { changePeerScope, scopeCommand } from '../../../federation/peerConsent';
import { loadPeers } from '../../../federation/pairing';
import { partners } from '../../../federation/protocol';
import { requireAdminSession } from '../../../utils/adminAuth';
import { logAdminAction } from '../../../utils/adminLog';
import { isDemoMode } from '../../../utils/demo';
import { rateLimit, RATE_LIMITS } from '../../../utils/rateLimit';
import { validateBody } from '../../../utils/schemas';

export default defineEventHandler(async event=>{
  const session=await requireAdminSession(event);
  if (isDemoMode()) throw createError({statusCode:404});
  setHeader(event,'cache-control','no-store');
  await rateLimit(event,{...RATE_LIMITS.mutation,prefix:'peer-scopes'});
  const cmd=await validateBody(event,scopeCommand);
  const peers=cmd.action==='open'?(await loadPeers(db,useRuntimeConfig().appSecret,partners())).peers:[];
  if (!await changePeerScope(db,peers,cmd)) throw createError({statusCode:409});
  await logAdminAction(event,session.user,{
    action:'federation.peer_scope.'+cmd.action,targetType:'federation',targetId:cmd.linkId.slice(0,12),
    summary:'Peer consent pilot scope changed',metadata:{enabled:cmd.action==='open'},
  });
  return {ok:true};
});
