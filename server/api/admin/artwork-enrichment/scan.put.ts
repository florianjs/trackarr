import { sql } from 'drizzle-orm';
import { SITE_PLUGINS } from '../../../../shared/utils/sitePlugins';
import { db } from '../../../db';
import { tmdbCredential } from '../../../utils/artworkProviderKey';
import { requireAdminSession } from '../../../utils/adminAuth';
import { logAdminAction } from '../../../utils/adminLog';
import { validateBody } from '../../../utils/schemas';
import { getArtworkEnrichmentSettings, getSettingFresh, setSetting, SETTINGS_KEYS } from '../../../utils/settings';

export default defineEventHandler(async event => {
  const session = await requireAdminSession(event);
  const { paused, previous, formats } = await validateBody(event, SITE_PLUGINS.artwork.schema);
  const key = SETTINGS_KEYS.ARTWORK_ENRICHMENT_PAUSED;
  await db.transaction(async tx => {
    await tx.execute(sql`select pg_advisory_xact_lock(7202671)`);
    if (previous !== undefined && (await getSettingFresh(key, tx) === 'true') !== previous) {
      throw createError({ statusCode: 409, message: 'Scan state changed. Refresh and try again.' });
    }
    // A resume from the plugin centre must still match the formats shown there.
    if (!paused && formats) {
      const { posters, banners } = await getArtworkEnrichmentSettings(tx);
      if ((!posters && !banners) || posters !== formats.posters || banners !== formats.banners || !(await tmdbCredential(tx)).value) {
        throw createError({ statusCode: 409, message: 'Check the artwork settings before resuming.' });
      }
    }
    await setSetting(key, String(paused), tx);
  });
  await logAdminAction(event, session.user, {
    action: 'settings.artwork_enrichment.scan_pause',
    targetType: 'settings',
    summary: paused ? 'Paused artwork enrichment scans' : 'Resumed artwork enrichment scans',
    metadata: { paused },
  });
  return { paused };
});
