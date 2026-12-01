import { and, eq } from 'drizzle-orm';
import { db } from '../../../db';
import { users } from '../../../db/schema';
import { protectEndpoint } from '../../../utils/rateLimit';
import { validateBody, twoFactorCodeSchema } from '../../../utils/schemas';
import { generateRecoveryCodes, hashRecoveryCode } from '../../../utils/totp';
import {
  requireSecondFactorProof,
  secondFactorAlreadyUsed,
  secondFactorUnused,
  secondFactorUsed,
} from '../../../utils/twoFactor';

/**
 * POST /api/auth/2fa/recovery-codes
 * Replace the recovery codes (used up, or the list was lost or seen by
 * someone). Asks for a current code of the authenticator, not a recovery
 * code: whoever found the old list must not be able to mint a new one.
 * The old codes stop working; the new ones are returned this one time.
 */
export default defineEventHandler(async (event) => {
  await protectEndpoint(event, 'mutation');
  const session = await requireAuthSession(event);
  const { code } = await validateBody(event, twoFactorCodeSchema);

  const accepted = await requireSecondFactorProof(event, session, code, { allowRecovery: false });

  const recoveryCodes = generateRecoveryCodes();
  const [updated] = await db
    .update(users)
    .set({ ...secondFactorUsed(accepted), totpRecoveryCodes: recoveryCodes.map(hashRecoveryCode) })
    .where(and(eq(users.id, session.user.id), eq(users.totpEnabled, true), secondFactorUnused(accepted)))
    .returning({ id: users.id });
  if (!updated) throw secondFactorAlreadyUsed();

  return { recoveryCodes };
});
