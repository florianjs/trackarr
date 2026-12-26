import { pageAllowed, pagePreview } from '../../../../shared/utils/sitePages';
import { validateBody } from '../../../utils/schemas';
import { pageView } from '../../../utils/pageView';
import { visibleBlocks } from '../../../utils/pageConditions';

export default defineEventHandler(async event => {
  setHeader(event, 'Cache-Control', 'private, no-store');
  await requireAdminSession(event);
  const { draft, role, member } = await validateBody(event, pagePreview);
  if (!pageAllowed(draft.audience, role)) throw createError({ statusCode: 403 });
  const { page, hidden } = await visibleBlocks(draft, { role, member });
  return { ...await pageView(page, { role }, true), hidden };
});
