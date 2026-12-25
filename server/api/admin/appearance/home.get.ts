import { requireAdminSession } from '../../../utils/adminAuth';
import { getSettingFresh, SETTINGS_KEYS } from '../../../utils/settings';
import { HOME_DESIGNS, homeSchema, parseAppearance, type HomeSettings } from '../../../../shared/utils/appearance';

// Drafts stay out of /api/appearance, including the draft of the active design.
export default defineEventHandler(async (event) => {
  await requireAdminSession(event);
  const drafts: Partial<Record<HomeSettings['design'], HomeSettings>> = {};
  await Promise.all(HOME_DESIGNS.map(async design => {
    const raw = await getSettingFresh('home_draft_' + design);
    if (!raw) return;
    const parsed = homeSchema.safeParse(JSON.parse(raw));
    if (parsed.success && parsed.data.design === design) drafts[design] = parsed.data;
  }));
  // Not from the cache: another node may have just replaced the quest image.
  const { home } = parseAppearance(await getSettingFresh(SETTINGS_KEYS.APPEARANCE));
  return { ...drafts, live: home };
});
