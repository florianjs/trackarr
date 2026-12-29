import { requireAdminSession } from '../../../utils/adminAuth';
import { getTokenHours } from '../../../utils/freeleechTokens';

/** GET /api/admin/freeleech/tokens: how long a token lasts */
export default defineEventHandler(async (event) => {
  await requireAdminSession(event);
  return { hours: await getTokenHours() };
});
