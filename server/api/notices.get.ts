import { eq } from 'drizzle-orm';
import { db, schema } from '../db';
import { homeAnnouncements } from '../utils/shoutbox';
import type { AuthUserState } from '../utils/adminAuth';
import { getAnnouncementMessage, getAnnouncementType, getSetting, isAnnouncementEnabled, SETTINGS_KEYS } from '../utils/settings';

export default defineEventHandler(async event => {
  const { user } = await requireAuthSession(event);
  const [prefs, messages, enabled, message, type, version] = await Promise.all([
    db.query.memberPreferences.findFirst({
      where: eq(schema.memberPreferences.userId, user.id),
      columns: { dismissedAt: true, dismissedSite: true },
    }),
    homeAnnouncements({ ...user, roleId: (event.context.authUser as AuthUserState).roleId }),
    isAnnouncementEnabled(), getAnnouncementMessage(), getAnnouncementType(),
    getSetting(SETTINGS_KEYS.ANNOUNCEMENT_VERSION),
  ]);
  const id = version || 'initial';
  const latest = messages[0];
  return {
    site: enabled && message && prefs?.dismissedSite !== id ? { id, message, type } : null,
    channel: latest && (!prefs?.dismissedAt || latest.createdAt > prefs.dismissedAt) ? latest : null,
  };
});
