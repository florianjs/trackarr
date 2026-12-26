import { pageChange } from '../../../../shared/utils/sitePages';
import { savePage } from '../../../utils/sitePages';
import { logAdminAction } from '../../../utils/adminLog';
import { validateBody } from '../../../utils/schemas';

export default defineEventHandler(async event => {
  setHeader(event, 'Cache-Control', 'private, no-store');
  const { user } = await requireAdminSession(event);
  const change = await validateBody(event, pageChange);
  const result = await savePage(change);
  await logAdminAction(event, user, {
    action: 'pages.' + change.action, targetType: 'page', targetId: result.id,
    summary: 'Updated custom page', metadata: { revision: result.revision },
  });
  return result;
});
