import { pageSlug } from '../../../../shared/utils/sitePages';
import { publishedPage } from '../../../utils/sitePages';
import { sponsorImage, sponsorViewer } from '../../../utils/sponsor';

export default defineEventHandler(async event => {
  setHeader(event, 'Cache-Control', 'private, no-store');
  const { user } = await requireAuthSession(event);
  const viewer = sponsorViewer(event, user);
  const slug = pageSlug.safeParse(getRouterParam(event, 'slug'));
  if (!slug.success) throw createError({ statusCode: 404 });
  const page = await publishedPage(slug.data, viewer.role, user.id);
  if (!page.blocks.some(row => row.type === 'sponsor')) throw createError({ statusCode: 404 });
  return sponsorImage(event, viewer);
});
