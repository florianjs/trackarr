import { sql } from 'drizzle-orm';
import { db } from '../../../db';
import { SITE_PLUGINS } from '../../../../shared/utils/sitePlugins';
import { requireAdminSession } from '../../../utils/adminAuth';
import { logAdminAction } from '../../../utils/adminLog';
import { validateBody } from '../../../utils/schemas';
import { SETTINGS_KEYS, getSettingFresh, setSetting, forgetSetting } from '../../../utils/settings';

const settingsSchema = SITE_PLUGINS.watchlist.schema.extend({
  previous: SITE_PLUGINS.watchlist.schema,
});

/**
 * PUT /api/admin/watchlist/settings
 * Turn the whole watchlist on or off
 */
export default defineEventHandler(async (event) => {
  const session = await requireAdminSession(event);
  const { enabled, previous } = await validateBody(event, settingsSchema);
  await db.transaction(async tx => {
    // A site may still have the implicit default, with no row to lock.
    await tx.execute(sql`select pg_advisory_xact_lock(7202668)`);
    const current = await getSettingFresh(SETTINGS_KEYS.WATCHLIST_ENABLED, tx) !== 'false';
    if (previous.enabled !== current) {
      throw createError({ statusCode: 409, message: 'Watchlist settings changed. Refresh and try again.' });
    }
    await setSetting(SETTINGS_KEYS.WATCHLIST_ENABLED, String(enabled), tx);
  });
  forgetSetting(SETTINGS_KEYS.WATCHLIST_ENABLED);
  await logAdminAction(event, session.user, {
    action: 'settings.watchlist.update',
    targetType: 'settings',
    summary: `Turned the watchlist ${enabled ? 'on' : 'off'}`,
    metadata: { enabled },
  });
  return { enabled };
});
