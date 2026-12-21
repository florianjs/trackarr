import { Overloaded } from '../../../federation/lease';
import { db } from '../../../db';
import { protectionSchema, storage } from '../../../federation/storage';
import { invalidateTrackerTorrents } from '../../../tracker/client';
import { requireAdminSession } from '../../../utils/adminAuth';
import { logAdminAction } from '../../../utils/adminLog';
import { isDemoMode } from '../../../utils/demo';
import { rateLimit, RATE_LIMITS } from '../../../utils/rateLimit';
import { validateBody } from '../../../utils/schemas';

export default defineEventHandler(async event=>{
  const session=await requireAdminSession(event);
  if (isDemoMode()) throw createError({statusCode:404});
  setHeader(event,'cache-control','no-store');
  const cmd=await validateBody(event,protectionSchema);
  await rateLimit(event,cmd.action==='status'?RATE_LIMITS.admin:RATE_LIMITS.mutation);
  const result=await storage(db,useRuntimeConfig().appSecret,cmd).catch(error=>{
    if (error instanceof Overloaded) {
      setHeader(event,'retry-after',Number(error.retryAfter) || 30);
      throw createError({statusCode:429,message:'Federation capacity busy'});
    }
    return null;
  });
  if (result?.published) invalidateTrackerTorrents();
  if (cmd.action!=='status') {
    await logAdminAction(event,session.user,{
      action:'federation.protection.'+cmd.action,targetType:'federation',targetId:'id' in cmd?cmd.id:'protection',
      summary:result?'Protection action completed':'Protection action refused',metadata:{success:!!result},
    });
  }
  if (!result) throw createError({statusCode:409,message:'Check protection evidence and permissions'});
  return result;
});
