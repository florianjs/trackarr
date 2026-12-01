import { eq } from 'drizzle-orm';
import { db } from '../../../db';
import { users } from '../../../db/schema';
import { isStaffTwoFactorRequired } from '../../../utils/settings';
import { staffNeedsTwoFactor } from '../../../../shared/utils/twoFactor';

/**
 * GET /api/auth/2fa/status
 * Two-factor state of the current account. Never returns the secret: it is
 * shown once, by the setup.
 */
export default defineEventHandler(async (event) => {
  const session = await requireAuthSession(event);

  const [account] = await db
    .select({ enabled: users.totpEnabled, recoveryCodes: users.totpRecoveryCodes })
    .from(users)
    .where(eq(users.id, session.user.id))
    .limit(1);

  const enabled = Boolean(account?.enabled);
  const isStaff = session.user.isAdmin || session.user.isModerator;
  // The staff rule is nobody else's business: a member is not told whether
  // moderators can still sign in with a password alone
  const staffRequired = isStaff && (await isStaffTwoFactorRequired());

  return {
    enabled,
    recoveryCodesLeft: enabled ? (account?.recoveryCodes.length ?? 0) : 0,
    // The site requires two-factor for moderators and admins (staff only)
    staffRequired,
    // Staff tools are closed to this account until it turns two-factor on
    setupRequired: staffNeedsTwoFactor(session.user, enabled, staffRequired),
  };
});
