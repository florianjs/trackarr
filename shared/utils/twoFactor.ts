/**
 * Two-factor authentication: what the server and the pages agree on.
 */

/** Page where a member turns two-factor on and off */
export const TWO_FACTOR_PAGE = '/security';

/**
 * `data.twoFactor` of the 401 answered by POST /api/auth/login once the
 * password is proven:
 * - required: the account has two-factor on and no code was sent. Not a
 *   failed attempt: the page shows the code field and submits again.
 * - invalid: the code was wrong, expired or already used.
 */
export type LoginTwoFactorState = 'required' | 'invalid';

/**
 * `data.code` of the 403 answered by the staff guards while the site requires
 * two-factor for staff and this staff member has not turned it on
 */
export const TWO_FACTOR_SETUP_REQUIRED = 'two_factor_setup_required';

/** What `$fetch` throws for an h3 error: `data` is the JSON body */
interface FetchErrorLike {
  statusCode?: number;
  data?: { data?: { twoFactor?: unknown; code?: unknown } };
}

/** The login answer asking for (or refusing) a code, or null for any other error */
export function loginTwoFactorState(error: unknown): LoginTwoFactorState | null {
  const state = (error as FetchErrorLike | null)?.data?.data?.twoFactor;
  return state === 'required' || state === 'invalid' ? state : null;
}

/** True for the refusal of a staff tool to a staff member without two-factor */
export function isTwoFactorSetupRequired(error: unknown): boolean {
  return (error as FetchErrorLike | null)?.data?.data?.code === TWO_FACTOR_SETUP_REQUIRED;
}

/**
 * Staff tools are closed to this account until it turns two-factor on: the
 * site requires it for moderators and admins, and the account has not done it
 */
export function staffNeedsTwoFactor(
  user: { isAdmin: boolean; isModerator: boolean },
  totpEnabled: boolean,
  requiredForStaff: boolean
): boolean {
  return requiredForStaff && (user.isAdmin || user.isModerator) && !totpEnabled;
}

/** "ABCD EFGH IJKL": a secret is copied by hand four characters at a time */
export function groupInFours(text: string): string {
  return text.replace(/\s+/g, '').replace(/(.{4})(?=.)/g, '$1 ');
}
