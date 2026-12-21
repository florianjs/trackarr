import { db } from '../../../db';
import { monitorPage, monitorSchema, queueChecks } from '../../../federation/monitor';
import { requireAdminSession } from '../../../utils/adminAuth';
import { logAdminAction } from '../../../utils/adminLog';
import { isDemoMode } from '../../../utils/demo';
import { rateLimit, RATE_LIMITS } from '../../../utils/rateLimit';
import { validateBody } from '../../../utils/schemas';

export default defineEventHandler(async event=>{
  const session=await requireAdminSession(event);
  if (isDemoMode()) throw createError({statusCode:404});
  setHeader(event,'cache-control','no-store');
  const cmd=await validateBody(event,monitorSchema);
  await rateLimit(event,cmd.action==='list'?RATE_LIMITS.admin:RATE_LIMITS.mutation);
  if (cmd.action==='list') {
    const report=await monitorPage(db,cmd);
    if (!report) throw createError({statusCode:409});
    return report;
  }
  const result=await queueChecks(db,cmd.ids);
  if (!result) throw createError({statusCode:409});
  await logAdminAction(event,session.user,{
    action:'federation.monitor.recheck',targetType:'federation',targetId:'coverage',
    summary:'Requested custody checks',metadata:{queued:result.queued.length,refused:result.refused.length},
  });
  return result;
});
