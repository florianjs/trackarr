import { pageAllowed, pagePreview } from '../../../../shared/utils/sitePages';
import { validateBody } from '../../../utils/schemas';
import { pageView } from '../../../utils/pageView';

export default defineEventHandler(async event => {
  setHeader(event, 'Cache-Control', 'private, no-store');
  await requireAdminSession(event);
  const { draft, role } = await validateBody(event, pagePreview);
  if (!pageAllowed(draft.audience, role)) throw createError({ statusCode: 403 });
  return pageView(draft, { role }, true);
});
