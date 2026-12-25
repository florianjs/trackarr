import { markMentionsRead } from '../../utils/mentions';

/**
 * POST /api/mentions/read
 * The member opened their list: nothing in it is new any more
 */
export default defineEventHandler(async (event) => {
  const { user } = await requireAuthSession(event);
  await markMentionsRead(user.id);
  return { ok: true };
});
