import { getAppearance } from '../utils/settings';

/**
 * GET /api/appearance
 * Public: theme, fonts, login design, images and text overrides, applied on
 * every page including the login page (no auth required)
 */
export default defineEventHandler(async () => {
  const appearance = await getAppearance();
  // Never publish a private torrent identifier on the login page.
  const { bannerHash, captions, picks, rule, title, description, ...publicHome } = appearance.home;
  const home = { ...publicHome, title: '', description: '' };
  return { ...appearance, home };
});
