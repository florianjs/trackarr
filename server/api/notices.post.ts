import { sql } from 'drizzle-orm';
import { z } from 'zod';
import { rateLimit, RATE_LIMITS } from '../utils/rateLimit';
import { db, schema } from '../db';
import { homeAnnouncements } from '../utils/shoutbox';
import type { AuthUserState } from '../utils/adminAuth';
import { getSetting, SETTINGS_KEYS } from '../utils/settings';
import { validateBody } from '../utils/schemas';

export default defineEventHandler(async event => {
  const { user } = await requireAuthSession(event);
  await rateLimit(event, RATE_LIMITS.mutation);
  const { kind, id } = await validateBody(event, z.object({
    kind: z.enum(['site', 'channel']), id: z.string().min(1).max(64),
  }));
  const prefs = schema.memberPreferences;
  // Only dismiss the version displayed when the member clicked, never a later one.
  if (kind === 'site') {
    const current = await getSetting(SETTINGS_KEYS.ANNOUNCEMENT_VERSION);
    if ((current || 'initial') === id) {
      await db.insert(prefs).values({ userId: user.id, dismissedSite: id })
        .onConflictDoUpdate({ target: prefs.userId, set: { dismissedSite: id } });
    }
  } else {
    const messages = await homeAnnouncements({ ...user, roleId: (event.context.authUser as AuthUserState).roleId });
    const date = messages.find(m => m.id === id)?.createdAt;
    if (date) {
      await db.insert(prefs).values({ userId: user.id, dismissedAt: date })
        .onConflictDoUpdate({ target: prefs.userId, set: {
          dismissedAt: sql`greatest(${prefs.dismissedAt}, excluded.dismissed_at)`,
        } });
    }
  }
  return { success: true };
});
