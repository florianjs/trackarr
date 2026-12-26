import { getClientIP } from './rateLimit';
import { requireStaffNetwork } from './staffNetwork';
import type { H3Event } from 'h3';
import { and, eq, sql } from 'drizzle-orm';
import { db } from '../db';
import { users } from '../db/schema';

/**
 * Authenticate an RSS feed request: logged-in session, or ?passkey= for
 * feed readers. A private tracker must not list its torrents publicly.
 * Returns the id of the member reading the feed.
 */
export async function requireFeedAccess(event: H3Event): Promise<string> {
  const session = await getUserSession(event);
  if (session.user) {
    return (await requireAuthSession(event)).user.id;
  }

  const passkey = getQuery(event).passkey;
  if (typeof passkey !== 'string' || !/^[a-f0-9]{32}([a-f0-9]{8})?$/i.test(passkey)) {
    throw createError({ statusCode: 401, message: 'Passkey required' });
  }

  const [user] = await db
    .select({ id: users.id, isAdmin: users.isAdmin, isModerator: users.isModerator })
    .from(users)
    .where(
      and(
        eq(users.passkey, passkey.toLowerCase()),
        eq(users.isBanned, false),
        sql`(${users.reservedUntil} is null or ${users.reservedUntil} <= ${Date.now()})`,
        // Locked until the sign-up payment is confirmed
        eq(users.paymentPending, false),
        // Held by the multi-account guard
        eq(users.ipHold, false)
      )
    )
    .limit(1);

  if (!user) {
    throw createError({ statusCode: 401, message: 'Invalid passkey' });
  }
  requireStaffNetwork(user, getClientIP(event));
  return user.id;
}
