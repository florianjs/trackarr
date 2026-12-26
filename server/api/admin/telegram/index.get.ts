import { requireAdminSession } from '../../../utils/adminAuth';
import { telegramSnapshot, getTelegramState, telegramToken } from '../../../utils/telegram';

/**
 * GET /api/admin/telegram
 * The token itself never leaves the server: only whether there is one
 */
export default defineEventHandler(async (event) => {
  await requireAdminSession(event);
  setHeader(event, 'Cache-Control', 'private, no-store');
  const [{ config, version }, state] = await Promise.all([telegramSnapshot(), getTelegramState()]);
  return { config, version, hasToken: telegramToken() !== '', sentAt: state?.sentAt ?? null, error: state?.error ?? null };
});
