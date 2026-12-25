import { listMentions } from '../../utils/mentions';
import type { AuthUserState } from '../../utils/adminAuth';

/**
 * GET /api/mentions
 * The latest shouts and comments that mention the member
 */
export default defineEventHandler(async (event) => {
  const { user } = await requireAuthSession(event);
  setHeader(event, 'Cache-Control', 'private, no-store');
  return listMentions({ ...user, roleId: (event.context.authUser as AuthUserState).roleId });
});
