import { listPages } from '../../../utils/sitePages';

export default defineEventHandler(async event => {
  setHeader(event, 'Cache-Control', 'private, no-store');
  await requireAdminSession(event);
  return listPages();
});
