import { requireAdminSession } from '../../../utils/adminAuth';
import { logAdminAction } from '../../../utils/adminLog';
import { SETTINGS_KEYS, deleteSetting, forgetSetting, getSettingFresh } from '../../../utils/settings';
import { withPanicLock } from '../../../utils/panicRun';
import { quarantine } from '../../../federation/canary';

/**
 * DELETE /api/admin/canary
 * Remove the warrant canary. Readers take its absence as the signal: this is
 * how the site says what it may not be allowed to say.
 */
export default defineEventHandler(async (event) => {
  const session = await requireAdminSession(event);

  const existed = await withPanicLock(async tx => {
    const present = await getSettingFresh(SETTINGS_KEYS.WARRANT_CANARY, tx);
    await deleteSetting(SETTINGS_KEYS.WARRANT_CANARY, tx);
    await quarantine(tx);
    return present !== null;
  });
  forgetSetting(SETTINGS_KEYS.WARRANT_CANARY);

  if (existed) {
    await logAdminAction(event, session.user, {
      action: 'canary.remove',
      targetType: 'settings',
      summary: 'Removed the warrant canary',
    });
  }

  return { status: 'none' as const, statement: null, publishedAt: null, expiresAt: null, validDays: null };
});
