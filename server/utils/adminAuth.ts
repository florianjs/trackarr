import type { H3Event } from 'h3';
import { eq, sql } from 'drizzle-orm';
import { db } from '../db';
import { users } from '../db/schema';
import { checkSession, type SessionCheck } from './sessionRules';
import { isStaffTwoFactorRequired, type SettingsExecutor } from './settings';
import { TWO_FACTOR_SETUP_REQUIRED, staffNeedsTwoFactor } from '../../shared/utils/twoFactor';
import { delegatedMembers } from './delegatedRequest';
import { requireStaffNetwork } from './staffNetwork';

export const authUserColumns = {
  username: users.username,
  reservedUntil: users.reservedUntil,
  isBanned: users.isBanned,
  paymentPending: users.paymentPending,
  ipHold: users.ipHold,
  isAdmin: users.isAdmin,
  isModerator: users.isModerator,
  passkey: users.passkey,
  roleId: users.roleId,
  sessionVersion: users.sessionVersion,
  totpEnabled: users.totpEnabled,
};

// Compile this hot query once. Its result is never cached between requests:
// revocations and changes to roles must take effect on the next request.
const authUserQuery = db.select(authUserColumns).from(users)
  .where(eq(users.id, sql.placeholder('userId'))).limit(1).prepare('auth_user');

export async function readAuthUser(userId: string, executor: SettingsExecutor = db) {
  if (executor !== db) {
    const [user] = await executor.select(authUserColumns).from(users).where(eq(users.id, userId)).limit(1);
    return user;
  }
  const [user] = await authUserQuery.execute({ userId });
  return user;
}

export interface AuthUserState {
  username: string;
  reservedUntil?: number | null;
  isBanned: boolean;
  paymentPending: boolean;
  ipHold: boolean;
  isAdmin: boolean;
  isModerator: boolean;
  passkey: string;
  roleId: string | null;
  sessionVersion: number;
  totpEnabled: boolean;
}

/**
 * SET value for users.session_version that revokes every session cookie
 * issued before the update
 */
export function bumpedSessionVersion() {
  return sql`${users.sessionVersion} + 1`;
}

/**
 * Error for a session that may no longer be used (see checkSession)
 */
export function sessionRejection(check: SessionCheck) {
  return check === 'revoked'
    ? createError({ statusCode: 401, message: 'Session expired, please sign in again' })
    : createError({ statusCode: 403, message: 'Your account has been banned' });
}

/**
 * Require user authentication and check for bans. Accounts waiting for their
 * sign-up payment are refused (402) unless `allowPaymentPending`: only the
 * payment endpoints let them through. Accounts held by the multi-account
 * guard are refused (423) unless `allowIpHold` (the appeal endpoints), or
 * while their payment is pending on the payment endpoints: the sign-up is
 * paid first, the appeal comes after.
 */
export async function requireAuthSession(
  event: H3Event,
  options: { allowPaymentPending?: boolean; allowIpHold?: boolean; executor?: SettingsExecutor } = {}
) {
  const delegated = delegatedMembers.get(event);
  const session = delegated?.session ?? await requireUserSession(event);

  // Roles come from the DB, never from the cookie: a demoted admin keeps an
  // old sealed cookie with isAdmin=true. Reuse the middleware lookup if done.
  let dbUser = options.executor ? undefined : event.context.authUser as AuthUserState | undefined;

  if (!dbUser) dbUser = await readAuthUser(session.user.id, options.executor);

  // Banned, or revoked by a session_version bump (ban, sign out everywhere)
  const check = checkSession(session.sessionVersion, dbUser);
  if (!dbUser || check !== 'valid') {
    if (!delegated) await clearUserSession(event);
    throw sessionRejection(check);
  }
  if (delegated) requireStaffNetwork(dbUser, delegated.ip);

  if (dbUser.reservedUntil && dbUser.reservedUntil > Date.now()) throw createError({ statusCode: 423, message: 'Account reserved' });

  if (dbUser.paymentPending && !options.allowPaymentPending) {
    throw createError({ statusCode: 402, message: 'Payment required to activate your account' });
  }

  const payingFirst = dbUser.paymentPending && options.allowPaymentPending;
  if (dbUser.ipHold && !options.allowIpHold && !payingFirst) {
    throw createError({ statusCode: 423, message: 'Account on hold: this IP address is shared with another account' });
  }

  // While the site requires two-factor for staff, a moderator or admin who
  // has not turned it on is an ordinary member for this request. Decided here
  // rather than in the staff guards alone: many member endpoints grant staff
  // powers from these two flags (deleting a post, editing a torrent).
  const staffSuspended = staffNeedsTwoFactor(
    dbUser,
    dbUser.totpEnabled,
    await isStaffTwoFactorRequired(options.executor)
  );

  event.context.authUser = dbUser;
  event.context.staffTwoFactorMissing = staffSuspended;
  session.user.username = dbUser.username;
  session.user.isAdmin = dbUser.isAdmin && !staffSuspended && (!delegated || delegated.role === 'admin');
  session.user.isModerator = !staffSuspended && (delegated?.role === 'moderator'
    ? dbUser.isModerator || dbUser.isAdmin
    : dbUser.isModerator && (!delegated || delegated.role === 'admin'));

  return session;
}

/**
 * Require authentication and return the user's current tracker passkey.
 * The passkey is read from the DB, never stored in the client-visible session.
 */
export async function requireUserPasskey(event: H3Event): Promise<string> {
  await requireAuthSession(event);
  return (event.context.authUser as AuthUserState).passkey;
}

/**
 * While the site requires two-factor authentication for staff (Admin →
 * Security), a moderator or admin who has not turned it on is refused the
 * staff tools. The pages recognise `data.code` and send them to the page
 * where it is set up (isTwoFactorSetupRequired, shared/utils/twoFactor.ts).
 * Call it after requireAuthSession: it reads the account state loaded there.
 */
function assertStaffTwoFactor(event: H3Event) {
  // Set by requireAuthSession, which also took the staff flags away
  if (!event.context.staffTwoFactorMissing) return;

  throw createError({
    statusCode: 403,
    message:
      'Two-factor authentication is required for moderators and admins: turn it on in your account security settings',
    data: { code: TWO_FACTOR_SETUP_REQUIRED },
  });
}

/**
 * Require moderator or admin authentication
 */
export async function requireModeratorSession(event: H3Event) {
  const session = await requireAuthSession(event);

  // First: a staff member who owes a two-factor setup has lost the staff
  // flags, and must be told why rather than "moderator access required"
  assertStaffTwoFactor(event);
  if (!session.user?.isAdmin && !session.user?.isModerator) {
    throw createError({
      statusCode: 403,
      message: 'Moderator access required',
    });
  }

  return session;
}

/**
 * Require admin authentication
 * Uses requireAuthSession and checks isAdmin flag
 */
export async function requireAdminSession(event: H3Event) {
  const session = await requireAuthSession(event);

  assertStaffTwoFactor(event);
  if (!session.user?.isAdmin) {
    throw createError({
      statusCode: 403,
      message: 'Admin access required',
    });
  }

  return session;
}
