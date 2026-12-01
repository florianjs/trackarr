import type { H3Event } from 'h3';
import type { UserSessionRequired } from '#auth-utils';
import { and, eq, lt, or, sql } from 'drizzle-orm';
import { db } from '../db';
import { users } from '../db/schema';
import { getClientIP, assertAccountNotLocked, recordAccountFailure } from './rateLimit';
import { isStaffTwoFactorRequired } from './settings';
import { checkSecondFactor, type SecondFactorResult } from './totp';
import { staffNeedsTwoFactor } from '../../shared/utils/twoFactor';

/**
 * Two-factor authentication, the part that touches the database and the
 * session. The rules themselves are pure and tested: server/utils/totp.ts.
 */

/** A code checkSecondFactor accepted, not yet written as used */
export type AcceptedSecondFactor = Extract<SecondFactorResult, { outcome: 'totp' | 'recovery' }>;

/** The two-factor columns of users, as checkSecondFactor reads them */
export const secondFactorColumns = {
  totpEnabled: users.totpEnabled,
  totpSecret: users.totpSecret,
  totpLastStep: users.totpLastStep,
  totpRecoveryCodes: users.totpRecoveryCodes,
};

/**
 * SET values that mark an accepted code as used: the time step is recorded,
 * or the recovery code leaves the list
 */
export function secondFactorUsed(accepted: AcceptedSecondFactor) {
  return accepted.outcome === 'totp'
    ? { totpLastStep: accepted.step }
    : { totpRecoveryCodes: sql`array_remove(${users.totpRecoveryCodes}, ${accepted.hash}::text)` };
}

/**
 * WHERE condition that holds only while an accepted code is still unused.
 * Every UPDATE acting on a code carries it: of two requests sending the same
 * code at the same moment, the database lets one through.
 */
export function secondFactorUnused(accepted: AcceptedSecondFactor) {
  return accepted.outcome === 'totp'
    ? lt(users.totpLastStep, accepted.step)
    : sql`${accepted.hash}::text = any(${users.totpRecoveryCodes})`;
}

/**
 * Write an accepted code as used. False when another request used it first:
 * the caller treats that like a wrong code.
 */
export async function burnSecondFactor(userId: string, accepted: AcceptedSecondFactor): Promise<boolean> {
  const rows = await db
    .update(users)
    .set(secondFactorUsed(accepted))
    .where(and(eq(users.id, userId), eq(users.totpEnabled, true), secondFactorUnused(accepted)))
    .returning({ id: users.id });
  return rows.length > 0;
}

/**
 * A signed-in member proves they still hold their authenticator (or, when
 * `allowRecovery`, a recovery code) before changing their two-factor
 * settings. A stolen session cookie must not be enough to turn it off.
 *
 * Wrong codes count like failed logins, for the account as a whole: a known
 * browser gets no exemption here, the six digits must not be guessable by
 * whoever holds the session. The caller still has to write the code as used
 * (secondFactorUsed, secondFactorUnused).
 */
export async function requireSecondFactorProof(
  event: H3Event,
  session: UserSessionRequired,
  code: string,
  options: { allowRecovery: boolean }
): Promise<AcceptedSecondFactor> {
  const ip = getClientIP(event);
  const clientIp = ip === 'unknown' ? undefined : ip;
  await assertAccountNotLocked(session.user.username, clientIp);

  const [account] = await db
    .select(secondFactorColumns)
    .from(users)
    .where(eq(users.id, session.user.id))
    .limit(1);

  const result = account
    ? checkSecondFactor(account, code, Date.now(), options)
    : ({ outcome: 'not_required' } as const);

  if (result.outcome === 'not_required') {
    throw createError({ statusCode: 409, message: 'Two-factor authentication is not enabled' });
  }
  if (result.outcome === 'code_required' || result.outcome === 'invalid') {
    await recordAccountFailure(session.user.username, clientIp);
    throw createError({ statusCode: 400, message: 'Invalid two-factor code' });
  }
  return result;
}

/** Answer when the database refused a code another request used first */
export function secondFactorAlreadyUsed() {
  return createError({
    statusCode: 409,
    message: 'This code was just used: wait for the next one',
  });
}

/**
 * Whether the session must carry the "set two-factor up first" mark: the
 * account is staff, has it off, and the site requires it for staff
 */
export async function staffTwoFactorPending(
  user: { isAdmin: boolean; isModerator: boolean },
  totpEnabled: boolean
): Promise<boolean> {
  return staffNeedsTwoFactor(user, totpEnabled, await isStaffTwoFactorRequired());
}

/** What the admin Security tab shows about the staff requirement */
export interface StaffTwoFactorPolicy {
  /** Moderators and admins must have two-factor on to use the staff tools */
  required: boolean;
  /** The admin asking has it on: the condition to switch the requirement on */
  ownEnabled: boolean;
  /** Moderators and admins (not banned), and how many of them have it on */
  staffTotal: number;
  staffEnabled: number;
}

export async function getStaffTwoFactorPolicy(ownEnabled: boolean): Promise<StaffTwoFactorPolicy> {
  const [staff] = await db
    .select({
      total: sql<number>`count(*)`.mapWith(Number),
      enabled: sql<number>`count(*) filter (where ${users.totpEnabled})`.mapWith(Number),
    })
    .from(users)
    .where(and(or(eq(users.isAdmin, true), eq(users.isModerator, true)), eq(users.isBanned, false)));

  return {
    required: await isStaffTwoFactorRequired(),
    ownEnabled,
    staffTotal: staff?.total ?? 0,
    staffEnabled: staff?.enabled ?? 0,
  };
}

/**
 * Re-issue the session cookie after the member turned two-factor on or off,
 * so the pages stop (or start) sending a staff member to the setup page
 */
export async function refreshTwoFactorSession(
  event: H3Event,
  session: UserSessionRequired,
  totpEnabled: boolean
): Promise<void> {
  const twoFactorSetup = await staffTwoFactorPending(session.user, totpEnabled);
  await setUserSession(event, { ...session, user: { ...session.user, twoFactorSetup } });
}
