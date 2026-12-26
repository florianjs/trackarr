import { and, eq, sql } from 'drizzle-orm';
import { REGISTRATION_LOCK } from '../../utils/sitePlugins';
import { db } from '../../db';
import { users, bannedIps } from '../../db/schema';
import { validateBody, loginSchema } from '../../utils/schemas';
import { redis } from '../../redis/client';
import { FAKE_CHALLENGE_MARKER, shouldStoreLastLoginIp } from '../../utils/crypto';
import { isHoneypotFilled } from '../../utils/honeypot';
import { SecurityAlertType, sendSecurityAlert } from '../../utils/alerts';
import { detectSharedIp, lockSharedIp, recordSharedIpPeers } from '../../utils/multiAccount';
import { invalidateTrackerUsers } from '../../tracker/client';
import {
  burnVerifierCheck,
  checkVerifier,
  hashVerifier,
  isHashedVerifier,
} from '../../utils/verifier';
import {
  assertAccountNotLocked,
  getClientIP,
  protectEndpoint,
  recordAccountFailure,
} from '../../utils/rateLimit';
import {
  KNOWN_DEVICE_COOKIE,
  KNOWN_DEVICE_MAX_AGE,
  isKnownDevice,
  knownDeviceToken,
} from '../../utils/knownDevice';
import { checkSecondFactor } from '../../utils/totp';
import { requireStaffNetwork, staffNetwork } from '../../utils/staffNetwork';
import { burnSecondFactor, staffTwoFactorPending } from '../../utils/twoFactor';
import type { LoginTwoFactorState } from '../../../shared/utils/twoFactor';

/**
 * POST /api/auth/login
 * Authenticate with the zero-knowledge verifier: derived from the password in
 * the browser, which never sends the password itself
 */
export default defineEventHandler(async (event) => {
  await protectEndpoint(event, 'login');

  // Validate request body with Zod (username, challenge, verifier)
  const body = await validateBody(event, loginSchema);
  if (isHoneypotFilled(body.hpot_field)) {
    void sendSecurityAlert(SecurityAlertType.HONEYPOT_TRIGGERED, {
      title: 'Bot filled the hidden login field',
      description: 'Login refused like a wrong password',
      ip: getClientIP(event),
      details: { username: body.username },
    }).catch(() => {});
    throw createError({ statusCode: 401, message: 'Invalid credentials' });
  }

  // Not tied to the account: resolved before looking it up
  const ip = getClientIP(event);
  const clientIp = ip === 'unknown' ? null : ip;
  const sessionSecret = useRuntimeConfig().appSecret;
  await assertAccountNotLocked(
    body.username,
    clientIp ?? undefined,
    isKnownDevice(getCookie(event, KNOWN_DEVICE_COOKIE), body.username, sessionSecret)
  );

  // Atomically consume the challenge: a concurrent request cannot reuse it
  const userId = await redis.getdel(`login:${body.challenge}`);
  if (!userId) {
    throw createError({
      statusCode: 401,
      message: 'Invalid or expired challenge',
    });
  }

  // IP ban: checked before looking the account up
  if (clientIp) {
    const isIpBanned = await db
      .select()
      .from(bannedIps)
      .where(eq(bannedIps.ip, clientIp))
      .limit(1)
      .then((r) => r.length > 0);

    if (isIpBanned) {
      throw createError({
        statusCode: 403,
        message: 'Your IP address is banned',
      });
    }
  }

  // Pages loaded before the protocol change still send a proof
  if (!body.verifier) {
    throw createError({
      statusCode: 400,
      message: 'The login form was updated: please reload the page',
    });
  }

  // Unknown usernames get a decoy challenge: fail exactly like a bad password
  const user =
    userId === FAKE_CHALLENGE_MARKER
      ? undefined
      : await db
          .select()
          .from(users)
          .where(eq(users.id, userId))
          .limit(1)
          .then((r) => r[0]);

  // The verifier is derived from the password in the browser (the password
  // never leaves it) and compared with its stored scrypt hash
  const valid =
    user && user.username === body.username && user.authVerifier
      ? await checkVerifier(user.authVerifier, body.verifier)
      : // Same cost as a real check: timing must not reveal unknown accounts
        await burnVerifierCheck(body.verifier).then(() => false);

  if (!valid || !user) {
    await recordAccountFailure(body.username, clientIp ?? undefined);
    throw createError({
      statusCode: 401,
      message: 'Invalid credentials',
    });
  }

  // Row written before verifiers were hashed: convert it now
  if (user.authVerifier && !isHashedVerifier(user.authVerifier)) {
    await db
      .update(users)
      .set({ authVerifier: await hashVerifier(body.verifier) })
      .where(and(eq(users.id, user.id), eq(users.authVerifier, user.authVerifier)));
  }

  // Only after the proof: before it, the answer would tell anyone guessing
  // usernames that this account exists and is banned
  if (user.isBanned) {
    throw createError({
      statusCode: 403,
      message: 'Your account has been banned',
    });
  }

  if (user.reservedUntil != null) {
    // The opening may have moved during password verification. Once the
    // deadline passes under this lock, launch edits cannot move it again.
    await db.transaction(async tx => {
      await tx.execute(sql`select pg_advisory_xact_lock(${REGISTRATION_LOCK})`);
      const [current] = await tx.select({ until: users.reservedUntil }).from(users).where(eq(users.id, user.id));
      if (!current) throw createError({ statusCode: 401 });
      if (current.until && current.until > Date.now()) {
        throw createError({ statusCode: 423, message: 'Account reserved until launch', data: { code: 'PRE_LAUNCH' } });
      }
    });
  }

  requireStaffNetwork(user, ip);

  // Second factor, only now that the password is proven: asked any earlier,
  // it would tell anyone which accounts have two-factor on
  const secondFactor = checkSecondFactor(user, body.code, Date.now());
  if (secondFactor.outcome === 'code_required') {
    // Not a failed attempt: the page shows the code field and submits again,
    // with a fresh challenge (this one is spent)
    throw createError({
      statusCode: 401,
      message: 'Two-factor code required',
      data: { twoFactor: 'required' satisfies LoginTwoFactorState },
    });
  }
  if (
    secondFactor.outcome === 'invalid' ||
    // Used up in the same statement that checks it still is unused: the same
    // code sent twice at once signs in once
    (secondFactor.outcome !== 'not_required' && !(await burnSecondFactor(user.id, secondFactor)))
  ) {
    // Counted like a wrong password: six digits must not be guessable
    await recordAccountFailure(body.username, clientIp ?? undefined);
    throw createError({
      statusCode: 401,
      message: 'Invalid two-factor code',
      data: { twoFactor: 'invalid' satisfies LoginTwoFactorState },
    });
  }

  // Update last seen and (unless opted out) IP. Multi-account guard: hold the
  // account when another one in good standing already uses this IP. Serialized
  // per IP, and the hold is only ever set here (never cleared: that is a staff
  // decision), unless staff exempted the account meanwhile.
  // When STORE_LAST_LOGIN_IP=false, storedLastIp is null so no IP is persisted
  // (and any previously stored value is cleared on the next sign-in).
  const privateStaff = staffNetwork.configured && (user.isAdmin || user.isModerator);
  const storedLastIp = !privateStaff && shouldStoreLastLoginIp() ? clientIp : null;
  const ipHold = await db.transaction(async (tx) => {
    await lockSharedIp(tx, storedLastIp);
    const detected = !user.ipHold && (await detectSharedIp(storedLastIp, user.id, user, tx));
    const [row] = await tx
      .update(users)
      .set({
        lastSeen: new Date(),
        lastIp: storedLastIp,
        ...(detected ? { ipHold: sql`not ${users.ipExempt}` } : {}),
      })
      .where(eq(users.id, user.id))
      .returning({ ipHold: users.ipHold });
    if (detected) await recordSharedIpPeers(tx, user.id, storedLastIp);
    return row?.ipHold ?? false;
  });
  // Newly held: the tracker refuses the account too, without waiting for its cache
  if (ipHold && !user.ipHold) invalidateTrackerUsers();

  // This browser now counts as known for the account: a guessing attack on
  // it will not lock this browser out (server/utils/knownDevice.ts)
  if (sessionSecret) {
    setCookie(event, KNOWN_DEVICE_COOKIE, knownDeviceToken(user.username, sessionSecret), {
      httpOnly: true,
      secure: useRuntimeConfig(event).session?.cookie?.secure !== false,
      sameSite: 'lax',
      path: '/api/auth',
      maxAge: KNOWN_DEVICE_MAX_AGE,
    });
  }

  // Set user session using nuxt-auth-utils
  await setUserSession(event, {
    user: {
      id: user.id,
      username: user.username,
      isAdmin: user.isAdmin,
      isModerator: user.isModerator,
      uploaded: user.uploaded,
      downloaded: user.downloaded,
      paymentPending: user.paymentPending,
      ipHold,
      // Staff requirement: the pages send them to the two-factor setup
      twoFactorSetup: await staffTwoFactorPending(user, user.totpEnabled),
    },
    loggedInAt: Date.now(),
    sessionVersion: user.sessionVersion,
  });

  return {
    success: true,
    user: {
      id: user.id,
      username: user.username,
      isAdmin: user.isAdmin,
      isModerator: user.isModerator,
      uploaded: user.uploaded,
      downloaded: user.downloaded,
      paymentPending: user.paymentPending,
      ipHold,
    },
  };
});
