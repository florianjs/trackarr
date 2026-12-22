import { db } from '../../../db';
import { requireAdminSession } from '../../../utils/adminAuth';
import { isDemoMode } from '../../../utils/demo';
import { rateLimit, RATE_LIMITS } from '../../../utils/rateLimit';
import { validateBody } from '../../../utils/schemas';
import { previewPage, previewSchema } from '../../../federation/preview';

export default defineEventHandler(async event => {
  await requireAdminSession(event);
  if (isDemoMode()) throw createError({ statusCode: 404 });
  await rateLimit(event, RATE_LIMITS.admin);
  setHeader(event, 'cache-control', 'no-store');
  const result = await previewPage(db, await validateBody(event, previewSchema));
  if (!result) throw createError({ statusCode: 409, message: 'Federation locked' });
  return result;
});
