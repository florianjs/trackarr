import { getAppearance } from '../utils/settings';
import { DEFAULT_LAYOUT } from '../../shared/utils/siteLayout';

/**
 * GET /api/appearance
 * Public: theme, fonts, login design, images and text overrides, applied on
 * every page including the login page (no auth required)
 */
export default defineEventHandler(async (event) => {
  const [appearance, session] = await Promise.all([getAppearance(), getUserSession(event)]);
  // Never publish a private torrent identifier on the login page.
  const { bannerHash, captions, picks, rule, title, description, ...publicHome } = appearance.home;
  const home = { ...publicHome, title: '', description: '' };
  // Same for the titles and categories an admin gave to the blocks
  if (!session.user) home.sections = home.sections?.map(({ options, ...row }) => row);
  // Menu links can point to private places (a Discord invite): members only.
  const layout = session.user ? appearance.layout : DEFAULT_LAYOUT;
  return { ...appearance, home, layout };
});
