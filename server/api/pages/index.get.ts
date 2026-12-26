import { pageMenu } from '../../utils/sitePages';
import { pageRole } from '../../../shared/utils/sitePages';

export default defineEventHandler(async event => {
  setHeader(event, 'Cache-Control', 'private, no-store');
  const { user } = await requireAuthSession(event);
  return pageMenu(pageRole(user));
});
