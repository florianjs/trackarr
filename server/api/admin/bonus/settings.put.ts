import { z } from 'zod';
import { requireAdminSession } from '../../../utils/adminAuth';
import { describeFields, logAdminAction } from '../../../utils/adminLog';
import { validateBody } from '../../../utils/schemas';
import { SETTINGS_KEYS, getBonusSettings, setSetting } from '../../../utils/settings';
import { profileCosmetics } from '../../../utils/cosmetics';

const bonusSettingsSchema = z.object({
  enabled: z.boolean().optional(),
  pointsPerSeedDay: z.number().min(0).max(100000).optional(),
  maxSeedingTorrents: z.number().int().min(0).max(10000).optional(),
  pointsPerUpload: z.number().min(0).max(100000).optional(),
  bountyMinPoints: z.number().int().min(1).max(1000000).optional(),
  profileCosmetics: z.object({
    avatar_frame: z.boolean(),
    profile_banner: z.boolean(),
    name_color: z.boolean(),
    profile_scenes: z.boolean(),
  }).optional(),
});

/**
 * PUT /api/admin/bonus/settings
 */
export default defineEventHandler(async (event) => {
  const session = await requireAdminSession(event);
  const body = await validateBody(event, bonusSettingsSchema);

  const map = [
    ['enabled', SETTINGS_KEYS.BONUS_ENABLED],
    ['pointsPerSeedDay', SETTINGS_KEYS.BONUS_POINTS_PER_SEED_DAY],
    ['maxSeedingTorrents', SETTINGS_KEYS.BONUS_MAX_SEEDING_TORRENTS],
    ['pointsPerUpload', SETTINGS_KEYS.BONUS_POINTS_PER_UPLOAD],
    ['bountyMinPoints', SETTINGS_KEYS.BOUNTY_MIN_POINTS],
  ] as const;

  for (const [field, key] of map) {
    const value = body[field];
    if (value !== undefined) await setSetting(key, String(value));
  }
  if (body.profileCosmetics !== undefined) {
    await setSetting(SETTINGS_KEYS.PROFILE_COSMETICS, JSON.stringify(body.profileCosmetics));
  }

  const changed = Object.fromEntries(Object.entries(body).filter(([, value]) => value !== undefined));
  await logAdminAction(event, session.user, {
    action: 'settings.bonus.update',
    targetType: 'settings',
    summary: describeFields('Updated bonus settings', Object.keys(changed).sort()),
    metadata: changed,
  });

  const [settings, cosmetics] = await Promise.all([getBonusSettings(), profileCosmetics()]);
  return { ...settings, profileCosmetics: cosmetics };
});
