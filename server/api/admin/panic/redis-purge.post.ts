import { requireAdminSession } from '../../../utils/adminAuth';
import { retryPanicRedisPurge } from '../../../utils/panicRun';
import { protectEndpoint } from '../../../utils/rateLimit';

export default defineEventHandler(async event => {
  await requireAdminSession(event);
  await protectEndpoint(event, 'auth');
  return { redisPurgePending: !await retryPanicRedisPurge() };
});
