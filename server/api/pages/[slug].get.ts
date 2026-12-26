import { sponsorViewer } from '../../utils/sponsor';
import { pageSlug } from '../../../shared/utils/sitePages';
import { publishedPage } from '../../utils/sitePages';
import { pageView } from '../../utils/pageView';

export default defineEventHandler(async event => {
  setHeader(event, 'Cache-Control', 'private, no-store');
  const { user } = await requireAuthSession(event);
  const slug = pageSlug.safeParse(getRouterParam(event, 'slug'));
  if (!slug.success) throw createError({ statusCode: 404 });
  const viewer = sponsorViewer(event, user);
  return pageView(await publishedPage(slug.data, viewer.role, user.id), viewer);
});
