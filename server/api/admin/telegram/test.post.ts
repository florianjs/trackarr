import { requireAdminSession } from '../../../utils/adminAuth';
import { rateLimit, RATE_LIMITS } from '../../../utils/rateLimit';
import { validateBody } from '../../../utils/schemas';
import { sendTelegram, telegramBlocked } from '../../../utils/telegram';
import { telegramSchema } from '../../../../shared/utils/telegram';

/**
 * POST /api/admin/telegram/test
 * Send one test message to the channel being typed, before it is saved
 */
export default defineEventHandler(async (event) => {
  await requireAdminSession(event);
  await rateLimit(event, RATE_LIMITS.mutation);
  const { channel } = await validateBody(event, telegramSchema);
  if (!channel) throw createError({ statusCode: 400, message: 'No channel' });
  const blocked = await telegramBlocked();
  if (blocked) return { ok: false, error: blocked };
  const { ok, error } = await sendTelegram(channel, 'Test: the bot can post in this channel.');
  return { ok, error };
});
