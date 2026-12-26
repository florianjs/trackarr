import { pageSlug } from '../../../shared/utils/sitePages';
import { readPage } from '../../utils/pageView';

export default defineEventHandler(async event => {
  setHeader(event, 'Cache-Control', 'private, no-store');
  const slug = pageSlug.safeParse(getRouterParam(event, 'slug'));
  if (!slug.success) throw createError({ statusCode: 404 });
  return readPage(event, slug.data);
});
