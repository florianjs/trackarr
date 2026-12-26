import { z } from 'zod';
import type { CosmeticVisibilityKey } from '../../../../shared/utils/cosmeticVisibility';
import { requireAdminSession } from '../../../utils/adminAuth';
import { logAdminAction } from '../../../utils/adminLog';
import { validateBody } from '../../../utils/schemas';
import { SETTINGS_KEYS, setSetting } from '../../../utils/settings';

const schema = z.object({
  avatar_frame: z.boolean(),
  profile_banner: z.boolean(),
  name_color: z.boolean(),
  profile_scenes: z.boolean(),
} satisfies Record<CosmeticVisibilityKey, z.ZodBoolean>);

export default defineEventHandler(async event => {
  const session = await requireAdminSession(event);
  const visibility = await validateBody(event, schema);
  await setSetting(SETTINGS_KEYS.PROFILE_COSMETICS, JSON.stringify(visibility));
  await logAdminAction(event, session.user, {
    action: 'settings.appearance.profile_cosmetics.update',
    targetType: 'settings',
    summary: 'Updated profile cosmetic visibility',
    metadata: visibility,
  });
  return visibility;
});
