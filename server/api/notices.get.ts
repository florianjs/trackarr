import { eq } from 'drizzle-orm';
import { db, schema } from '../db';
import type { ShoutViewer } from '../utils/shoutboxRules';
import { homeAnnouncements } from '../utils/shoutbox';
import type { AuthUserState } from '../utils/adminAuth';
import { recordPresence } from '../utils/onlineMembers';
import { listMentions } from '../utils/mentions';
import { unreadCount } from '../utils/unreadCount';
import { getFreeleechState, getAnnouncementMessage, getAnnouncementType, getSetting, isAnnouncementEnabled, isShoutboxEnabled, SETTINGS_KEYS } from '../utils/settings';

export default defineEventHandler(async event => {
  const { user } = await requireAuthSession(event);
  const viewer = { ...user, roleId: (event.context.authUser as AuthUserState).roleId };
  // Optional: a slow Redis must not hold the answer back
  void recordPresence(user.id).catch(() => undefined);
  // Read again on every request, but once: two of the notices need it
  const shoutbox = isShoutboxEnabled();
  // No optional notice may suppress a change in charging policy. Null means
  // unavailable, distinct from a confirmed count of zero or inactive policy.
  const [unread, mentions, freeleech, notices] = await Promise.all([
    unreadCount(user.id).catch(() => null),
    listMentions(viewer, true, shoutbox).then(items => items.length).catch(() => null),
    getFreeleechState().catch(() => null),
    memberAnnouncements(viewer, shoutbox).catch(() => ({ site: null, channel: null })),
  ]);
  return {
    unread,
    mentions,
    freeleech: freeleech && { active: freeleech.active, until: freeleech.active ? freeleech.until : null },
    ...notices,
  };
});

async function memberAnnouncements(user: ShoutViewer, shoutbox: Promise<boolean>) {
  const [messages, enabled, message, type, version] = await Promise.all([
    homeAnnouncements(user, shoutbox),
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
    site: enabled && message && prefs?.dismissedSite !== id ? { id, message, type } : null,
    channel: latest && (!prefs?.dismissedAt || latest.createdAt > prefs.dismissedAt) ? latest : null,
  };
}
