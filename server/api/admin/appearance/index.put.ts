import { requireAdminSession } from '../../../utils/adminAuth';
import { knownTexts, logGeneralUpdate, mergeGeneral } from '../../../utils/appearancePublication';
import { updateAppearance } from '../../../utils/settings';
import { validateBody } from '../../../utils/schemas';
import { appearanceSchema } from '../../../../shared/utils/appearance';

/**
 * PUT /api/admin/appearance
 * Save theme, fonts, login layout and text overrides (admin only). Images are
 * set by POST /api/admin/appearance/image, so the stored ones are kept. Only an
 * explicit publication (PUT /api/admin/appearance/home) replaces the live home.
 */
export default defineEventHandler(async (event) => {
  const session = await requireAdminSession(event);
  const body = await validateBody(event, appearanceSchema);
  const texts = await knownTexts(body.texts);
  const { current, next } = await updateAppearance((stored) => mergeGeneral(stored, body, texts));
  await logGeneralUpdate(event, session.user, current, next);
  return next;
});
