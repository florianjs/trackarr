import { rateLimit, RATE_LIMITS } from '../../utils/rateLimit';
import { z } from 'zod';
import { requireAdminSession } from '../../utils/adminAuth';
import { logAdminAction } from '../../utils/adminLog';
import { validateBody } from '../../utils/schemas';
import { setSetting, SETTINGS_KEYS } from '../../utils/settings';

export default defineEventHandler(async event => {
  const { user } = await requireAdminSession(event);
  await rateLimit(event, RATE_LIMITS.admin);
  const { enabled } = await validateBody(event, z.object({ enabled: z.boolean() }));
  await setSetting(SETTINGS_KEYS.TROPHIES_ENABLED, String(enabled));
  await logAdminAction(event, user, {
    action: 'settings.trophies.update', targetType: 'settings',
    summary: enabled ? 'Enabled trophies' : 'Disabled trophies', metadata: { enabled },
  });
  return { enabled };
});
