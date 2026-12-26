import { sql } from 'drizzle-orm';
import { db } from '../../../db';
import { SITE_PLUGINS } from '../../../../shared/utils/sitePlugins';
import { requireAdminSession } from '../../../utils/adminAuth';
import { logAdminAction } from '../../../utils/adminLog';
import { validateBody } from '../../../utils/schemas';
import { SETTINGS_KEYS, getSettingFresh, setSetting, forgetSetting, shoutboxAllowed } from '../../../utils/settings';
import { getShoutReleases, setShoutReleases } from '../../../utils/shoutReleases';

const settingsSchema = SITE_PLUGINS.shoutbox.schema.extend({
  previous: SITE_PLUGINS.shoutbox.schema,
});

/**
 * PUT /api/admin/shoutbox/settings
 * Turn the whole shoutbox on or off
 */
export default defineEventHandler(async (event) => {
  const session = await requireAdminSession(event);
  const { enabled, previous } = await validateBody(event, settingsSchema);
  await db.transaction(async tx => {
    // A site may still have the implicit default, with no row to lock.
    await tx.execute(sql`select pg_advisory_xact_lock(7202667)`);
    const current = shoutboxAllowed(await getSettingFresh(SETTINGS_KEYS.SHOUTBOX_ENABLED, tx));
    if (previous.enabled !== current) {
      throw createError({ statusCode: 409, message: 'Shoutbox settings changed. Refresh and try again.' });
    }
    await setSetting(SETTINGS_KEYS.SHOUTBOX_ENABLED, String(enabled), tx);
    // Torrents published during the pause are not announced afterwards
    const releases = enabled && !current ? await getShoutReleases(tx) : null;
    if (releases) await setShoutReleases(releases.channelId, tx);
  });
  forgetSetting(SETTINGS_KEYS.SHOUTBOX_ENABLED);
  await logAdminAction(event, session.user, {
    action: 'settings.shoutbox.update',
    targetType: 'settings',
    summary: `Turned the shoutbox ${enabled ? 'on' : 'off'}`,
    metadata: { enabled },
  });
  return { enabled };
});
