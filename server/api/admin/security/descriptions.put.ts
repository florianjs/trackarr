import { requireAdminSession } from '../../../utils/adminAuth';
import { changedKeys, describeFields, logAdminAction } from '../../../utils/adminLog';
import { validateBody } from '../../../utils/schemas';
import { getDescriptionPolicy, setDescriptionPolicy } from '../../../utils/settings';
import { descriptionPolicySchema } from '../../../../shared/utils/descriptionPolicy';

/**
 * PUT /api/admin/security/descriptions
 * The policy applies when a description is displayed: nothing stored changes,
 * so it can be tightened or relaxed at any time.
 */
export default defineEventHandler(async (event) => {
  const session = await requireAdminSession(event);
  const policy = await validateBody(event, descriptionPolicySchema);
  const before = await getDescriptionPolicy();
  await setDescriptionPolicy(policy);

  await logAdminAction(event, session.user, {
    action: 'settings.descriptions.update',
    targetType: 'settings',
    summary: describeFields('Updated the description policy', changedKeys(before, policy)),
    metadata: {
      blockExternalLinks: policy.blockExternalLinks,
      blockExternalImages: policy.blockExternalImages,
      trustedHosts: policy.trustedHosts,
    },
  });

  return getDescriptionPolicy();
});
