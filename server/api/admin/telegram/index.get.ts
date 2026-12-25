import { requireAdminSession } from '../../../utils/adminAuth';
import { getTelegram, getTelegramState, telegramToken } from '../../../utils/telegram';

/**
 * GET /api/admin/telegram
 * The token itself never leaves the server: only whether there is one
 */
export default defineEventHandler(async (event) => {
  await requireAdminSession(event);
  const [config, state] = await Promise.all([getTelegram(), getTelegramState()]);
  return { config, hasToken: telegramToken() !== '', sentAt: state?.sentAt ?? null, error: state?.error ?? null };
});
