import { requireAdminSession } from '../../../utils/adminAuth';
import { telegramSnapshot, getTelegramState, telegramToken } from '../../../utils/telegram';
import { isDemoMode } from '../../../utils/demo';
import { telegramSetupReason } from '../../../../shared/utils/telegram';

/**
 * GET /api/admin/telegram
 * The token itself never leaves the server: only whether there is one
 */
export default defineEventHandler(async (event) => {
  await requireAdminSession(event);
  setHeader(event, 'Cache-Control', 'private, no-store');
  const [{ config, version }, state] = await Promise.all([telegramSnapshot(), getTelegramState()]);
  const hasToken = telegramToken() !== '';
  return { config, version, hasToken, reason: telegramSetupReason(config.channel, hasToken, isDemoMode()), sentAt: state?.sentAt ?? null, error: state?.error ?? null };
});
