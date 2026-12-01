import { and, eq } from 'drizzle-orm';
import { db } from '../../../db';
import { users } from '../../../db/schema';
import { protectEndpoint } from '../../../utils/rateLimit';
import { getSiteName } from '../../../utils/settings';
import { generateTotpSecret, otpauthUri } from '../../../utils/totp';
import { passwordProofSchema, validateBody } from '../../../utils/schemas';
import { requirePasswordProof } from '../../../utils/passwordProof';

/**
 * POST /api/auth/2fa/setup
 * Start setting two-factor up: a new secret is stored, not yet in use, and
 * returned with the link an authenticator app opens. Nothing changes for
 * sign-in until a first code confirms it (POST /api/auth/2fa/enable).
 * Calling it again replaces the pending secret. Asks for the password again
 * (same exchange as at login).
 */
export default defineEventHandler(async (event) => {
  await protectEndpoint(event, 'mutation');
  const session = await requireAuthSession(event);

  // The password, not just the session: with a stolen cookie alone, someone
  // could otherwise enrol their own authenticator and lock the owner out
  await requirePasswordProof(event, session, await validateBody(event, passwordProofSchema));

  const secret = generateTotpSecret();
  // Only while off: the secret in use is never replaced from a session alone,
  // it has to be turned off first (which asks for a code)
  const [updated] = await db
    .update(users)
    .set({ totpSecret: secret })
    .where(and(eq(users.id, session.user.id), eq(users.totpEnabled, false)))
    .returning({ id: users.id });
  if (!updated) {
    throw createError({ statusCode: 409, message: 'Two-factor authentication is already enabled' });
  }

  // The site name may hold markup (branding): the app shows it as plain text
  const issuer = (await getSiteName()).replace(/<[^>]*>/g, '');

  return { secret, uri: otpauthUri(issuer, session.user.username, secret) };
});
