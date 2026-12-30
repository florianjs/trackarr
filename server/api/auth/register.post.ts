import { isDemoMode } from '../../utils/demo';
import { count, eq, and, isNull, sql } from 'drizzle-orm';
import { db } from '../../db';
import { missingCategories } from '../../db/defaultCategories';
import { users, bannedIps, invitations, categories } from '../../db/schema';
import { generateToken, shouldStoreLastLoginIp } from '../../utils/crypto';
import { hashVerifier } from '../../utils/verifier';
import { isHoneypotFilled } from '../../utils/honeypot';
import { SecurityAlertType, sendSecurityAlert } from '../../utils/alerts';
import {
  isRegistrationOpen,
  setRegistrationOpen,
  getStarterUpload,
  isInviteEnabled,
  getDefaultInvites,
  getPaidRegistration,
} from '../../utils/settings';
import { registrationRequiresPayment } from '../../../shared/utils/paidRegistration';
import { offeredCurrencies } from '../../utils/payments/invoices';
import { isReservedUsername } from '../../../shared/utils/userModeration';
import { validateBody, registerSchema } from '../../utils/schemas';
import { verifyPoWSolution } from '../../utils/pow';
import { getClientIP, protectEndpoint } from '../../utils/rateLimit';
import { detectSharedIp, lockSharedIp, recordSharedIpPeers } from '../../utils/multiAccount';
import { requireStaffNetwork, staffNetwork } from '../../utils/staffNetwork';
import { getDefaultRoleId, lockRoleRules } from '../../utils/memberRoles';
import { getLaunch, REGISTRATION_LOCK } from '../../utils/sitePlugins';

/**
 * POST /api/auth/register
 * Register new user with Zero Knowledge Encryption
 * Server never receives password - only verifier and salt
 */
export default defineEventHandler(async (event) => {
  await protectEndpoint(event, 'auth');

  // Validate request body with Zod
  const body = await validateBody(event, registerSchema);
  if (isHoneypotFilled(body.hpot_field)) {
    void sendSecurityAlert(SecurityAlertType.HONEYPOT_TRIGGERED, {
      title: 'Bot filled the hidden registration field',
      description: 'Registration refused',
      ip: getClientIP(event),
      details: { username: body.username },
    }).catch(() => {});
    throw createError({ statusCode: 400, message: 'Registration failed' });
  }

  // Verify Proof of Work first (anti-abuse)
  const powValid = await verifyPoWSolution({
    challenge: body.powChallenge,
    nonce: body.powNonce,
    hash: body.powHash,
  });
  
  if (!powValid) {
    throw createError({
      statusCode: 400,
      message: 'Invalid or expired proof of work. Please refresh and try again.',
    });
  }

  // Check if IP is banned
  const ip = getClientIP(event);
  const clientIp = ip === 'unknown' ? null : ip;

  if (clientIp) {
    const isBanned = await db
      .select()
      .from(bannedIps)
      .where(eq(bannedIps.ip, clientIp))
      .limit(1)
      .then((r) => r.length > 0);

    if (isBanned) {
      throw createError({
        statusCode: 403,
        message: 'Your IP address is banned',
      });
    }
  }

  // Check if any users exist (setup mode)
  const userCount = await db.select({ count: count() }).from(users);
  const isFirstUser = userCount[0]!.count === 0;

  if (isFirstUser) requireStaffNetwork({ isAdmin: true, isModerator: false }, ip);

  if (isReservedUsername(body.username, isFirstUser)) {
    throw createError({ statusCode: 400, message: 'This username is reserved' });
  }

  // If not first user, check if registration is open or invite code is valid
  let validInvite = null;
  if (!isFirstUser) {
    const regOpen = await isRegistrationOpen();
    const inviteEnabled = await isInviteEnabled();

    // Check invite code if provided
    if (body.inviteCode && inviteEnabled) {
      validInvite = await db.query.invitations.findFirst({
        where: and(
          eq(invitations.code, body.inviteCode.toUpperCase()),
          isNull(invitations.usedBy)
        ),
      });

      // If invite code provided but not found/valid, throw error immediately
      if (!validInvite) {
        throw createError({
          statusCode: 400,
          message: 'Invalid invite code',
        });
      }

      // Check if invite is expired
      if (
        validInvite?.expiresAt &&
        new Date(validInvite.expiresAt) < new Date()
      ) {
        throw createError({
          statusCode: 403,
          message: 'Invite code has expired',
        });
      }
    }

    // Registration blocked if: not open AND no valid invite
    if (!regOpen && !validInvite) {
      throw createError({
        statusCode: 403,
        message: inviteEnabled
          ? 'Registration is closed. A valid invite code is required.'
          : 'Registration is currently closed',
      });
    }
  }

  // Check for existing username. Case-insensitive: "Admin" next to "admin"
  // reads as the same member (impersonation)
  const existingUsername = await db
    .select({ username: users.username })
    .from(users)
    .where(sql`lower(${users.username}) = lower(${body.username})`)
    .limit(1);

  if (existingUsername.length > 0) {
    throw createError({
      statusCode: 409,
      message: 'Username already taken',
    });
  }

  // Create user with ZKE credentials: the server never sees the password, and
  // stores only a hash of the verifier derived from it
  const userId = crypto.randomUUID();
  const authVerifier = await hashVerifier(body.authVerifier);
  const passkey = generateToken(16); // 32-char hex string for tracker auth
  const starterUpload = await getStarterUpload();
  const defaultInvites = await getDefaultInvites();

  // Paid registration: the account stays locked until the payment is confirmed
  const paidConfig = await getPaidRegistration();
  const paymentPending = registrationRequiresPayment(paidConfig, {
    isFirstUser,
    usedInvite: Boolean(validInvite),
    currencies: offeredCurrencies(paidConfig),
  });

  // Multi-account guard: set under the transaction locks below
  let ipHold = false;

  // For first user, require and hash panic password
  let panicPasswordHash: string | null = null;
  if (isFirstUser) {
    if (!body.panicPassword) {
      throw createError({
        statusCode: 400,
        message: 'Panic password is required for admin account',
      });
    }
    panicPasswordHash = await hashPassword(body.panicPassword);
  }

  const storedLastIp = !(isFirstUser && staffNetwork.configured) && shouldStoreLastLoginIp() ? clientIp : null;

  const reservedUntil = await db.transaction(async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(${REGISTRATION_LOCK})`);

    const launch = isFirstUser ? null : await getLaunch(tx);
    if (launch && !launch.reservations) {
      throw createError({ statusCode: 403, message: 'Pre-registration is closed' });
    }
    const opens = launch ? Date.parse(launch.endsAt) : null;

    // Another account already uses this IP (serialized with sign-ins from it)
    if (!isFirstUser) {
      await lockSharedIp(tx, storedLastIp);
      ipHold = await detectSharedIp(
        storedLastIp,
        null,
        { isAdmin: false, isModerator: false, ipExempt: false, ipHold: false },
        tx
      );
    }

    // Re-check under the lock: another request may have completed setup
    const [current] = await tx.select({ count: count() }).from(users);
    if ((current!.count === 0) !== isFirstUser) {
      throw createError({
        statusCode: 409,
        message: 'Registration state changed. Please try again.',
      });
    }

    // Same check under the lock: two sign-ups racing for "Bob" and "bob"
    // both passed the one above
    const [taken] = await tx
      .select({ id: users.id })
      .from(users)
      .where(sql`lower(${users.username}) = lower(${body.username})`)
      .limit(1);
    if (taken) {
      throw createError({ statusCode: 409, message: 'Username already taken' });
    }

    if (!isFirstUser) await lockRoleRules(tx);
    const defaultRoleId = isFirstUser ? null : await getDefaultRoleId(tx);

    await tx.insert(users).values({
      id: userId,
      username: body.username,
      authSalt: body.authSalt,
      authVerifier,
      passkey,
      reservedUntil: opens,
      isAdmin: isFirstUser,
      isModerator: false,
      roleId: defaultRoleId,
      defaultRoleId,
      lastIp: storedLastIp,
      uploaded: starterUpload,
      bonusPoints: isDemoMode() ? 5000 : 0,
      invitesRemaining: isFirstUser ? 10 : defaultInvites,
      panicPasswordHash,
      paymentPending,
      ipHold,
    });

    // A standalone first install may not have run the Docker seed script.
    if (isFirstUser && !(await tx.select({ id: categories.id }).from(categories).limit(1)).length) {
      await tx.insert(categories).values(missingCategories([])).onConflictDoNothing();
    }

    if (ipHold) {
      await recordSharedIpPeers(tx, userId, storedLastIp);
    }

    // Consume the invite only if still unused: one code, one account
    if (validInvite) {
      const consumed = await tx
        .update(invitations)
        .set({
          usedBy: userId,
          usedAt: new Date(),
        })
        .where(
          and(eq(invitations.id, validInvite.id), isNull(invitations.usedBy))
        )
        .returning({ id: invitations.id });

      if (consumed.length === 0) {
        throw createError({
          statusCode: 400,
          message: 'Invalid invite code',
        });
      }
    }
    return opens;
  });

  // No session, credentials or tracker access before launch.
  if (reservedUntil) return { success: true, reservedUntil, isFirstUser: false, user: null };

  // If first user, close registration by default
  if (isFirstUser) {
    await setRegistrationOpen(false);
  }

  // Set user session using nuxt-auth-utils
  await setUserSession(event, {
    user: {
      id: userId,
      username: body.username,
      isAdmin: isFirstUser,
      isModerator: false,
      uploaded: starterUpload,
      downloaded: 0,
      paymentPending,
      ipHold,
    },
    loggedInAt: Date.now(),
    sessionVersion: 0,
  });

  return {
    success: true,
    reservedUntil: null,
    isFirstUser,
    user: {
      id: userId,
      username: body.username,
      isAdmin: isFirstUser,
      isModerator: false,
      uploaded: starterUpload,
      downloaded: 0,
      paymentPending,
      ipHold,
    },
  };
});
