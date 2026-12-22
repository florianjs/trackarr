import { z } from 'zod';
import { db } from '../../../db';
import { capacityReport, policySchema } from '../../../federation/capacity';
import { federationDisabled } from '../../../federation/protocol';
import { requireAdminSession } from '../../../utils/adminAuth';
import { logAdminAction } from '../../../utils/adminLog';
import { rateLimit, RATE_LIMITS } from '../../../utils/rateLimit';
import { validateBody } from '../../../utils/schemas';

const change=z.object({revision:z.number().int().nonnegative(),policy:policySchema}).strict();

export default defineEventHandler(async event=>{
  const session=await requireAdminSession(event);
  if (federationDisabled()) throw createError({statusCode:404});
  setHeader(event,'cache-control','no-store');
  await rateLimit(event,RATE_LIMITS.admin);
  const input=await validateBody(event,change);
  const result=await capacityReport(db,input);
  if (!result) throw createError({statusCode:409,message:'Refresh the federation limits'});
  await logAdminAction(event,session.user,{
    action:'federation.capacity',targetType:'federation',targetId:'capacity',
    summary:'Updated federation limits',metadata:{...result.policy,revision:result.revision},
  });
  return result;
});
