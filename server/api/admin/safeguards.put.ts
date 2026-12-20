import { z } from 'zod';
import { requireAdminSession } from '../../utils/adminAuth';
import { shouldStoreLastLoginIp } from '../../utils/crypto';
import { describeFields, logAdminAction } from '../../utils/adminLog';
import { validateBody } from '../../utils/schemas';
import {
  getSlurFilterWords,
  isMultiAccountGuardEnabled,
  isSlurFilterEnabled,
  setSetting,
  SETTINGS_KEYS,
} from '../../utils/settings';

const safeguardsSchema = z.object({
  slurFilter: z.boolean().optional(),
  slurWords: z.string().max(10_000).optional(),
  multiAccountGuard: z.boolean().optional(),
});

/**
 * PUT /api/admin/safeguards
 */
export default defineEventHandler(async (event) => {
  const session = await requireAdminSession(event);
  const body = await validateBody(event, safeguardsSchema);

  if (body.slurFilter !== undefined) {
    await setSetting(SETTINGS_KEYS.SLUR_FILTER_ENABLED, String(body.slurFilter));
  }
  if (body.slurWords !== undefined) {
    await setSetting(SETTINGS_KEYS.SLUR_FILTER_WORDS, body.slurWords.trim());
  }
  if (body.multiAccountGuard !== undefined) {
    await setSetting(SETTINGS_KEYS.MULTI_ACCOUNT_GUARD, String(body.multiAccountGuard));
  }

  const fields = (['slurFilter', 'slurWords', 'multiAccountGuard'] as const).filter(
    (field) => body[field] !== undefined
  );
  await logAdminAction(event, session.user, {
    action: 'settings.safeguards.update',
    targetType: 'settings',
    summary: describeFields('Updated safeguards', [...fields]),
    // The word list itself is not copied here
    metadata: {
      ...(body.slurFilter !== undefined && { slurFilter: body.slurFilter }),
      ...(body.multiAccountGuard !== undefined && { multiAccountGuard: body.multiAccountGuard }),
    },
  });

  return {
    slurFilter: await isSlurFilterEnabled(),
    slurWords: await getSlurFilterWords(),
    multiAccountGuard: await isMultiAccountGuardEnabled(),
    // false: STORE_LAST_LOGIN_IP=false, the guard has no address to compare
    lastLoginIpStored: shouldStoreLastLoginIp(),
  };
});
