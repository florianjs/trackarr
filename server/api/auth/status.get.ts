import { getLaunch } from '../../utils/sitePlugins';
import { eq, sql } from 'drizzle-orm';
import { db } from '../../db';
import { users } from '../../db/schema';
import { getSetting, SETTINGS_KEYS, isInviteEnabled } from '../../utils/settings';
import { checkSession } from '../../utils/sessionRules';
import { staffTwoFactorPending } from '../../utils/twoFactor';
import type { PublicUser } from '~~/types/auth';

const statusAccount = db
  .select({
    username: users.username,
    uploaded: users.uploaded,
    downloaded: users.downloaded,
    isBanned: users.isBanned,
    paymentPending: users.paymentPending,
    ipHold: users.ipHold,
    isAdmin: users.isAdmin,
    isModerator: users.isModerator,
    sessionVersion: users.sessionVersion,
    totpEnabled: users.totpEnabled,
  })
  .from(users)
  .where(eq(users.id, sql.placeholder('userId')))
  .limit(1)
  .prepare('auth_status_account');

/**
 * GET /api/auth/status
 * Returns authentication status and tracker state
 */
export default defineEventHandler(async (event) => {
  // Get current user session
  const session = await getUserSession(event);

  // Get registration status
  const registrationOpen = await getSetting(SETTINGS_KEYS.REGISTRATION_OPEN);
  const inviteEnabled = await isInviteEnabled();

  let hasUsers = false;
  let publicUser: PublicUser | null = null;

  if (session.user) {
    // Fetch latest stats and roles from DB to ensure they are up to date
    const [dbUser] = await statusAccount.execute({ userId: session.user.id });

    if (dbUser) {
      hasUsers = true;
      // Banned, or session revoked (sign out everywhere)
      if (checkSession(session.sessionVersion, dbUser) !== 'valid') {
        await clearUserSession(event);
        publicUser = null;
      } else {
        // Staff requirement: follows a promotion, the admin switching the
        // requirement, and a two-factor reset by an admin
        const twoFactorSetup = await staffTwoFactorPending(dbUser, dbUser.totpEnabled);

        // Update session if stats or roles changed
        if (
          dbUser.username !== session.user.username ||
          dbUser.uploaded !== session.user.uploaded ||
          dbUser.downloaded !== session.user.downloaded ||
          dbUser.isAdmin !== session.user.isAdmin ||
          dbUser.isModerator !== session.user.isModerator ||
          dbUser.paymentPending !== Boolean(session.user.paymentPending) ||
          dbUser.ipHold !== Boolean(session.user.ipHold) ||
          twoFactorSetup !== Boolean(session.user.twoFactorSetup)
        ) {
          await setUserSession(event, {
            ...session,
            user: {
              ...session.user,
              username: dbUser.username,
              uploaded: dbUser.uploaded,
              downloaded: dbUser.downloaded,
              isAdmin: dbUser.isAdmin,
              isModerator: dbUser.isModerator,
              paymentPending: dbUser.paymentPending,
              ipHold: dbUser.ipHold,
              twoFactorSetup,
            },
          });
        }

        publicUser = {
          id: session.user.id,
          username: dbUser.username,
          isAdmin: dbUser.isAdmin,
          isModerator: dbUser.isModerator,
          uploaded: dbUser.uploaded,
          downloaded: dbUser.downloaded,
          paymentPending: dbUser.paymentPending,
          ipHold: dbUser.ipHold,
          twoFactorSetup,
        };
      }
    } else {
      // User not found in DB, clear session
      await clearUserSession(event);
      publicUser = null;
    }
  }

  // A signed-in member's row already answers the setup question.
  if (!hasUsers) {
    const [anyUser] = await db.select({ id: users.id }).from(users).limit(1);
    hasUsers = Boolean(anyUser);
  }

  return {
    // If no users exist, show setup page
    needsSetup: !hasUsers,
    // A broken poster must not lock people out of login or recovery.
    // Registration still checks the launch inside its own transaction.
    launch: hasUsers && !publicUser ? await db.transaction(async tx => {
      // Cancel the query in PostgreSQL even if a migration holds the table.
      await tx.execute(sql`set local statement_timeout = '500ms'`);
      return getLaunch(tx);
    }).catch(() => null) : null,
    // Current user info (null if not logged in) - passkey excluded
    user: publicUser,
    // Whether new registrations are allowed
    registrationOpen: registrationOpen === 'true',
    inviteEnabled,
  };
});
