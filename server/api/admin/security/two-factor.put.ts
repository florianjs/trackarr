import { z } from 'zod';
import { requireAdminSession, type AuthUserState } from '../../../utils/adminAuth';
import { logAdminAction } from '../../../utils/adminLog';
import { validateBody } from '../../../utils/schemas';
import { isStaffTwoFactorRequired, setStaffTwoFactorRequired } from '../../../utils/settings';
import { getStaffTwoFactorPolicy } from '../../../utils/twoFactor';

const policySchema = z.object({ required: z.boolean() });

/**
 * PUT /api/admin/security/two-factor
 * Require (or stop requiring) two-factor authentication for moderators and
 * admins. From then on the staff tools refuse staff who have not turned it
 * on, until they do.
 */
export default defineEventHandler(async (event) => {
  const session = await requireAdminSession(event);
  const { required } = await validateBody(event, policySchema);
  const ownEnabled = (event.context.authUser as AuthUserState).totpEnabled;

  // An admin without it would close the admin panel on themselves, this
  // setting included, and with a single admin nobody could reopen it
  if (required && !ownEnabled) {
    throw createError({
      statusCode: 409,
      message: 'Turn two-factor authentication on for your own account first',
    });
  }

  if (required !== (await isStaffTwoFactorRequired())) {
    await setStaffTwoFactorRequired(required);
    await logAdminAction(event, session.user, {
      action: 'settings.two_factor.update',
      targetType: 'settings',
      summary: required
        ? 'Required two-factor authentication for moderators and admins'
        : 'Stopped requiring two-factor authentication for moderators and admins',
      metadata: { required },
    });
  }

  return getStaffTwoFactorPolicy(ownEnabled);
});
