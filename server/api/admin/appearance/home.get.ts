import { requireAdminSession } from '../../../utils/adminAuth';
import { getAppearance, getSettingFresh } from '../../../utils/settings';
import { HOME_DESIGNS, homeSchema, type HomeSettings } from '../../../../shared/utils/appearance';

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
  const { home } = await getAppearance();
  return { ...drafts, live: home };
});
