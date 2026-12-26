import { requireAdminSession } from '../../../utils/adminAuth';
import { logAdminAction } from '../../../utils/adminLog';
import { validateBody } from '../../../utils/schemas';
import { setTelegram } from '../../../utils/telegram';
import { telegramSchema } from '../../../../shared/utils/telegram';
import { SITE_PLUGINS } from '../../../../shared/utils/sitePlugins';

const toggle = SITE_PLUGINS.telegram.schema;
const change = toggle.or(telegramSchema.safeExtend({
  expectedVersion: toggle.shape.expectedVersion.optional(),
}).strict());

/** PUT /api/admin/telegram */
export default defineEventHandler(async (event) => {
  const session = await requireAdminSession(event);
  const input = await validateBody(event, change);
  const config = await setTelegram(input);
  await logAdminAction(event, session.user, {
    action: 'settings.telegram.update',
    targetType: 'settings',
    summary: `Turned the Telegram bot ${config.enabled ? 'on' : 'off'}`,
    metadata: { enabled: config.enabled, description: config.description },
  });
  return 'channel' in input ? config : { enabled: config.enabled };
});
