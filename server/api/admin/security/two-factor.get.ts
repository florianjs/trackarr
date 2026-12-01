import { requireAdminSession, type AuthUserState } from '../../../utils/adminAuth';
import { getStaffTwoFactorPolicy } from '../../../utils/twoFactor';

/**
 * GET /api/admin/security/two-factor
 * Whether moderators and admins must use two-factor authentication, and how
 * many of them already have it on
 */
export default defineEventHandler(async (event) => {
  await requireAdminSession(event);
  return getStaffTwoFactorPolicy((event.context.authUser as AuthUserState).totpEnabled);
});
