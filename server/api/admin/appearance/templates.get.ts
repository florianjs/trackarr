import { requireAdminSession } from '../../../utils/adminAuth';
import { getSettingFresh } from '../../../utils/settings';
import type { SavedTheme } from '../../../../shared/utils/savedThemes';

export default defineEventHandler(async event => {
  const { user } = await requireAdminSession(event);
  setHeader(event, 'Cache-Control', 'private, no-store');
  const raw = await getSettingFresh('editor_themes_' + user.id);
  return JSON.parse(raw ?? '[]') as SavedTheme[];
});
