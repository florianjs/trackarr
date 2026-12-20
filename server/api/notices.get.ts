import { eq } from 'drizzle-orm';
import { db, schema } from '../db';
import { homeAnnouncements } from '../utils/shoutbox';
import type { AuthUserState } from '../utils/adminAuth';
import { unreadCount } from '../utils/unreadCount';
import { getFreeleechState, getAnnouncementMessage, getAnnouncementType, getSetting, isAnnouncementEnabled, SETTINGS_KEYS } from '../utils/settings';

export default defineEventHandler(async event => {
  const { user } = await requireAuthSession(event);
  const [unread, freeleech, messages, enabled, message, type, version] = await Promise.all([
    unreadCount(user.id), getFreeleechState(),
    homeAnnouncements({ ...user, roleId: (event.context.authUser as AuthUserState).roleId }),
    isAnnouncementEnabled(), getAnnouncementMessage(), getAnnouncementType(),
    getSetting(SETTINGS_KEYS.ANNOUNCEMENT_VERSION),
  ]);
  const id = version || 'initial';
  const latest = messages[0];
  // A dismissal only matters when there is something to display.
  const prefs = latest || (enabled && message)
    ? await db.query.memberPreferences.findFirst({
        where: eq(schema.memberPreferences.userId, user.id),
        columns: { dismissedAt: true, dismissedSite: true },
      })
    : undefined;
  return {
    unread,
    freeleech: { active: freeleech.active, until: freeleech.active ? freeleech.until : null },
    site: enabled && message && prefs?.dismissedSite !== id ? { id, message, type } : null,
    channel: latest && (!prefs?.dismissedAt || latest.createdAt > prefs.dismissedAt) ? latest : null,
  };
});
