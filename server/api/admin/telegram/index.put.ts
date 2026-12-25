import { requireAdminSession } from '../../../utils/adminAuth';
import { logAdminAction } from '../../../utils/adminLog';
import { validateBody } from '../../../utils/schemas';
import { setTelegram } from '../../../utils/telegram';
import { telegramSchema } from '../../../../shared/utils/telegram';

/** PUT /api/admin/telegram */
export default defineEventHandler(async (event) => {
  const session = await requireAdminSession(event);
  const config = await validateBody(event, telegramSchema);
  await setTelegram(config);
  await logAdminAction(event, session.user, {
    action: 'settings.telegram.update',
    targetType: 'settings',
    summary: `Turned the Telegram bot ${config.enabled ? 'on' : 'off'}`,
    metadata: config,
  });
  return config;
});
