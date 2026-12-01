import { and, eq } from 'drizzle-orm';
import { db } from '../../../db';
import { users } from '../../../db/schema';
import { protectEndpoint } from '../../../utils/rateLimit';
import { validateBody, twoFactorCodeSchema } from '../../../utils/schemas';
import {
  refreshTwoFactorSession,
  requireSecondFactorProof,
  secondFactorAlreadyUsed,
  secondFactorUnused,
} from '../../../utils/twoFactor';

/**
 * POST /api/auth/2fa/disable
 * Turn two-factor off, with a current code or a recovery code: the session
 * alone is not enough. The secret and the recovery codes are erased.
 */
export default defineEventHandler(async (event) => {
  await protectEndpoint(event, 'mutation');
  const session = await requireAuthSession(event);
  const { code } = await validateBody(event, twoFactorCodeSchema);

  const accepted = await requireSecondFactorProof(event, session, code, { allowRecovery: true });

  const [updated] = await db
    .update(users)
    .set({ totpSecret: null, totpEnabled: false, totpLastStep: 0, totpRecoveryCodes: [] })
    .where(and(eq(users.id, session.user.id), eq(users.totpEnabled, true), secondFactorUnused(accepted)))
    .returning({ id: users.id });
  if (!updated) throw secondFactorAlreadyUsed();

  // A staff member may now be sent back to the setup page (staff requirement)
  await refreshTwoFactorSession(event, session, false);

  return { success: true };
});
