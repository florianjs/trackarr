import { db } from '../../../db';
import { requireAdminSession } from '../../../utils/adminAuth';
import { logAdminAction } from '../../../utils/adminLog';
import { rateLimit, RATE_LIMITS } from '../../../utils/rateLimit';
import { validateBody } from '../../../utils/schemas';
import { questSettingsInputSchema, saveQuestSettings } from '../../../utils/quests';

export default defineEventHandler(async event => {
  await rateLimit(event, RATE_LIMITS.admin);
  const session = await requireAdminSession(event);
  const input = await validateBody(event, questSettingsInputSchema);
  const saved = await db.transaction(tx => saveQuestSettings(tx, input));
  await logAdminAction(event, session.user, {
    action: 'quests.settings.update', targetType: 'setting', targetId: 'streaks',
    summary: 'Updated streak and quest settings', metadata: saved,
  });
  return saved;
});
