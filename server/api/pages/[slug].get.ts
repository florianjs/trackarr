import { pageRole, pageSlug } from '../../../shared/utils/sitePages';
import { publishedPage } from '../../utils/sitePages';
import { pageView } from '../../utils/pageView';

export default defineEventHandler(async event => {
  setHeader(event, 'Cache-Control', 'private, no-store');
  const { user } = await requireAuthSession(event);
  const slug = pageSlug.safeParse(getRouterParam(event, 'slug'));
  if (!slug.success) throw createError({ statusCode: 404 });
  return pageView(await publishedPage(slug.data, pageRole(user)));
});
