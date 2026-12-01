import { and, eq } from 'drizzle-orm';
import { db } from '../../../db';
import { users } from '../../../db/schema';
import { protectEndpoint } from '../../../utils/rateLimit';
import { validateBody, twoFactorCodeSchema } from '../../../utils/schemas';
import { generateRecoveryCodes, hashRecoveryCode, verifyTotp } from '../../../utils/totp';
import { refreshTwoFactorSession, secondFactorColumns } from '../../../utils/twoFactor';
import { bumpedSessionVersion } from '../../../utils/adminAuth';

/**
 * POST /api/auth/2fa/enable
 * Confirm the setup with a first code: proof that the authenticator holds the
 * secret, without which turning it on would lock the member out. Returns the
 * recovery codes, this one time: only their hashes are stored.
 */
export default defineEventHandler(async (event) => {
  await protectEndpoint(event, 'mutation');
  const session = await requireAuthSession(event);
  const { code } = await validateBody(event, twoFactorCodeSchema);

  const [account] = await db
    .select(secondFactorColumns)
    .from(users)
    .where(eq(users.id, session.user.id))
    .limit(1);

  if (account?.totpEnabled) {
    throw createError({ statusCode: 409, message: 'Two-factor authentication is already enabled' });
  }
  if (!account?.totpSecret) {
    throw createError({ statusCode: 409, message: 'Start the two-factor setup first' });
  }

  const step = verifyTotp(account.totpSecret, code, Date.now());
  if (step === null) {
    throw createError({ statusCode: 400, message: 'Invalid two-factor code' });
  }

  const recoveryCodes = generateRecoveryCodes();
  // Only for the secret this code was checked against: a setup restarted in
  // another tab meanwhile must not be turned on with the old secret's code
  const [updated] = await db
    .update(users)
    .set({
      totpEnabled: true,
      // The confirming code is used up like any other
      totpLastStep: step,
      totpRecoveryCodes: recoveryCodes.map(hashRecoveryCode),
      // Every other session ends here: one opened with a stolen password or
      // cookie must not outlive the protection being turned on
      sessionVersion: bumpedSessionVersion(),
    })
    .where(
      and(
        eq(users.id, session.user.id),
        eq(users.totpEnabled, false),
        eq(users.totpSecret, account.totpSecret)
      )
    )
    .returning({ id: users.id, sessionVersion: users.sessionVersion });
  if (!updated) {
    throw createError({ statusCode: 409, message: 'The setup changed meanwhile, start it again' });
  }

  // This session continues, with the new version
  await refreshTwoFactorSession(event, { ...session, sessionVersion: updated.sessionVersion }, true);

  return { recoveryCodes };
});
