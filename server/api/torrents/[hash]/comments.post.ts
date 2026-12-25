import { requireRolePermission } from '~~/server/utils/memberRoles';
import { canAccessTorrent } from '../../../../shared/utils/contentRights';
import { eq } from 'drizzle-orm';
import { db } from '../../../db';
import { torrents, torrentComments } from '../../../db/schema';
import { requireAuthSession } from '../../../utils/adminAuth';
import { rateLimit, RATE_LIMITS } from '../../../utils/rateLimit';
import { checkCommentReply } from '../../../utils/replies';
import { recordMentions } from '../../../utils/mentions';
import { filterPublicText } from '../../../utils/slurFilter';
import {
  validateParam,
  validateBody,
  infoHashSchema,
  torrentCommentSchema,
} from '../../../utils/schemas';

export default defineEventHandler(async (event) => {
  const session = await requireAuthSession(event);
  await requireRolePermission(session.user, 'canComment');
  await rateLimit(event, RATE_LIMITS.mutation);

  // Validate hash parameter
  const hash = validateParam(event, 'hash', infoHashSchema);

  // Validate request body
  const body = await validateBody(event, torrentCommentSchema);

  // Find torrent by hash to get its UUID
  const torrent = await db.query.torrents.findFirst({
    where: eq(torrents.infoHash, hash.toLowerCase()),
    columns: { id:true, isActive:true, isApproved:true, uploaderId:true },
  });

  // Pending torrents are only visible to their uploader and staff
  if (!torrent || !canAccessTorrent(session.user, torrent)) {
    throw createError({
      statusCode: 404,
      message: 'Torrent not found',
    });
  }

  await checkCommentReply(torrent.id, body.replyTo);

  const [comment] = await db
    .insert(torrentComments)
    .values({
      id: crypto.randomUUID(),
      torrentId: torrent.id,
      authorId: session.user.id,
      content: await filterPublicText(body.content),
      replyTo: body.replyTo,
    })
    .returning();

  if (comment) await recordMentions(session.user, comment.content, { commentId: comment.id });
  return comment;
});
