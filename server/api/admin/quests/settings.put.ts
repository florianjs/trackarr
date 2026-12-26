import { db } from '../../../db';
import { requireAdminSession } from '../../../utils/adminAuth';
import { logAdminAction } from '../../../utils/adminLog';
import { rateLimit, RATE_LIMITS } from '../../../utils/rateLimit';
import { validateBody } from '../../../utils/schemas';
import { questSettingsInputSchema, saveQuestSettings } from '../../../utils/quests';
import { invalidateTracker } from '../../../tracker/client';
import { forgetSetting, SETTINGS_KEYS } from '../../../utils/settings';

export default defineEventHandler(async event => {
  await rateLimit(event, RATE_LIMITS.admin);
  const session = await requireAdminSession(event);
  const input = await validateBody(event, questSettingsInputSchema);
  const saved = await db.transaction(tx => saveQuestSettings(tx, input));
  // Invalidate the settings cache after the transaction commits so every read
  // sees the persisted values instead of a stale cached entry.
  forgetSetting(SETTINGS_KEYS.STREAKS_MODE);
  forgetSetting(SETTINGS_KEYS.QUESTS_AUTO_CLAIM);
  forgetSetting(SETTINGS_KEYS.STREAK_THRESHOLD_SECONDS);
  forgetSetting(SETTINGS_KEYS.STREAK_MILESTONE_LADDER);
  invalidateTracker('settings');
  await logAdminAction(event, session.user, {
    action: 'quests.settings.update', targetType: 'setting', targetId: 'streaks',
    summary: 'Updated streak and quest settings',
    metadata: { mode: saved.mode, autoClaim: saved.autoClaim, thresholdSeconds: saved.thresholdSeconds },
  });
  return saved;
});
