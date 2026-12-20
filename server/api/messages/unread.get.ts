import { unreadCount } from '../../utils/unreadCount';

/**
 * GET /api/messages/unread
 * Number of conversations with a message I have not read (sidebar badge)
 */
export default defineEventHandler(async (event) => {
  const { user } = await requireAuthSession(event);
  return { count: await unreadCount(user.id) };
});
