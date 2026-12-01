import type { H3Event } from 'h3';
import type { UserSessionRequired } from '#auth-utils';
import { eq } from 'drizzle-orm';
import { db } from '../db';
import { users } from '../db/schema';
import { redis } from '../redis/client';
import { burnVerifierCheck, checkVerifier } from './verifier';
import { assertAccountNotLocked, getClientIP, recordAccountFailure } from './rateLimit';
import { KNOWN_DEVICE_COOKIE, isKnownDevice } from './knownDevice';

/**
 * A signed-in member proves they know their password, with the same exchange
 * as at login (a single-use challenge, then the verifier derived from the
 * password in the browser). Asked before changes that an open session alone
 * must not allow: whoever holds a stolen cookie does not hold the password.
 *
 * Wrong passwords count like failed logins.
 */
export async function requirePasswordProof(
  event: H3Event,
  session: UserSessionRequired,
  proof: { challenge: string; verifier: string }
): Promise<void> {
  const ip = getClientIP(event);
  const clientIp = ip === 'unknown' ? undefined : ip;
  const { username } = session.user;
  await assertAccountNotLocked(
    username,
    clientIp,
    isKnownDevice(getCookie(event, KNOWN_DEVICE_COOKIE), username, process.env.NUXT_SESSION_PASSWORD)
  );

  // The challenge was issued for this very account (GET /api/auth/challenge)
  const challengeUser = await redis.getdel(`login:${proof.challenge}`);
  if (challengeUser !== session.user.id) {
    throw createError({ statusCode: 401, message: 'Invalid or expired challenge' });
  }

  const [account] = await db
    .select({ authVerifier: users.authVerifier })
    .from(users)
    .where(eq(users.id, session.user.id))
    .limit(1);

  const valid = account?.authVerifier
    ? await checkVerifier(account.authVerifier, proof.verifier)
    : await burnVerifierCheck(proof.verifier).then(() => false);
  if (!valid) {
    await recordAccountFailure(username, clientIp);
    throw createError({ statusCode: 401, message: 'Wrong password', data: { password: 'invalid' } });
  }
}
