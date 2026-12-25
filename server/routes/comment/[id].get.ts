import { eq, sql } from 'drizzle-orm';
import { db, schema } from '../../db';
import { canAccessTorrent } from '../../../shared/utils/contentRights';
import { COMMENTS_PER_PAGE } from '../../../shared/utils/listPages';
import { uuidSchema, validateParam } from '../../utils/schemas';

/**
 * GET /comment/:id
 * Where a mention in a comment leads. The page holding the comment is found
 * when the link is opened: comments posted meanwhile have moved it.
 */
export default defineEventHandler(async (event) => {
  const { user } = await requireAuthSession(event);
  const id = validateParam(event, 'id', uuidSchema);
  const { torrentComments: c, torrents: t } = schema;
  const [found] = await db.select({
    infoHash: t.infoHash, isActive: t.isActive, isApproved: t.isApproved, uploaderId: t.uploaderId,
    // Newest first, as on the torrent page
    page: sql<number>`(select count(*)::int from ${c} other where other.torrent_id = ${c.torrentId}
      and (other.created_at, other.id) > (${c.createdAt}, ${c.id})) / ${COMMENTS_PER_PAGE}::int + 1`,
  }).from(c).innerJoin(t, eq(t.id, c.torrentId)).where(eq(c.id, id));
  if (!found || !canAccessTorrent(user, found)) throw createError({ statusCode: 404, message: 'Comment not found' });
  return sendRedirect(event, `/torrents/${found.infoHash}?commentsPage=${found.page}#comment-${id}`, 302);
});
