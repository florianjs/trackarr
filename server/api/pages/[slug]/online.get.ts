import { pageRole, pageSlug } from '../../../../shared/utils/sitePages';
import { publishedPage } from '../../../utils/sitePages';
import { visibleMembers } from '../../../utils/onlineMembers';

export default defineEventHandler(async event => {
  setHeader(event, 'Cache-Control', 'private, no-store');
  const { user } = await requireAuthSession(event);
  const slug = pageSlug.safeParse(getRouterParam(event, 'slug'));
  if (!slug.success) throw createError({ statusCode: 404 });
  const page = await publishedPage(slug.data, pageRole(user), user.id);
  if (!page.blocks.some(row => row.type === 'online')) throw createError({ statusCode: 404 });
  return visibleMembers(user.id, 20);
});
