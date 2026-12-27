import { requireAdminSession } from '../../utils/adminAuth';
import { logAdminAction } from '../../utils/adminLog';
import { SETTINGS_KEYS, setSetting } from '../../utils/settings';
import { validateBody } from '../../utils/schemas';
import { playerSchema } from '../../media/policy';

export default defineEventHandler(async (event) => {
  const { user } = await requireAdminSession(event);
  const settings = await validateBody(event, playerSchema);
  await setSetting(SETTINGS_KEYS.MEDIA_PLAYER, JSON.stringify(settings));
  await logAdminAction(event, user, {
    action: 'settings.media.update', targetType: 'settings',
    summary: 'Updated media playback and ratio settings', metadata: { ...settings },
  });
  return settings;
});
