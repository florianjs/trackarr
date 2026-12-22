import { Overloaded } from '../../../federation/lease';
import { db } from '../../../db';
import { succession, successionSchema } from '../../../federation/succession';
import { invalidateTrackerTorrents } from '../../../tracker/client';
import { requireAdminSession } from '../../../utils/adminAuth';
import { logAdminAction } from '../../../utils/adminLog';
import { isDemoMode } from '../../../utils/demo';
import { rateLimit, RATE_LIMITS } from '../../../utils/rateLimit';
import { validateBody } from '../../../utils/schemas';

export default defineEventHandler(async event=>{
  const session=await requireAdminSession(event);
  if (isDemoMode()) throw createError({statusCode:404});
  await rateLimit(event,RATE_LIMITS.mutation);
  setHeader(event,'cache-control','no-store');
  const cmd=await validateBody(event,successionSchema);
  const result=await succession(db,useRuntimeConfig().appSecret,cmd).catch(error=>{
    if (error instanceof Overloaded) {
      setHeader(event,'retry-after',Number(error.retryAfter) || 30);
      throw createError({statusCode:429,message:'Federation capacity busy'});
    }
    return null;
  });
  if (result?.invalidated) invalidateTrackerTorrents();
  await logAdminAction(event,session.user,{
    action:'federation.succession.'+cmd.action, targetType:'federation', targetId:'succession',
    summary:result ? 'Succession check completed' : 'Succession refused',
    metadata:{success:!!result,accepted:result?.accepted ?? 0},
  });
  if (!result) throw createError({statusCode:409,message:'Check succession evidence and current permissions'});
  return result;
});
