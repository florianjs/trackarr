import { logAdminAction } from '~~/server/utils/adminLog';
import { contentActor } from '~~/server/utils/contentActor';
import { canMergeTorrents, mergeTorrents, unmergeTorrents } from '~~/server/utils/mergeTorrents';
import { listCounts } from '~~/server/utils/torrentListCount';
import { rateLimit, RATE_LIMITS } from '~~/server/utils/rateLimit';
import { validateBody } from '~~/server/utils/schemas';
import { torrentMergeSchema } from '~~/shared/utils/bulk';

/**
 * POST /api/torrents/merge
 * Show several releases as one in the list, or split them again. For staff and
 * for the roles an admin allowed.
 */
export default defineEventHandler(async (event) => {
  await rateLimit(event, RATE_LIMITS.mutation);
  const { user } = await requireAuthSession(event);
  if (!await canMergeTorrents(contentActor(event, user))) {
    throw createError({ statusCode: 403, message: 'Your role does not allow this action', data: { code: 'ROLE_DENIED' } });
  }
  const body = await validateBody(event, torrentMergeSchema);
  const count = body.action === 'merge'
    ? await mergeTorrents(body.infoHashes, body.main)
    : await unmergeTorrents(body.infoHashes);
  if (count) {
    // The list is a few rows shorter or longer at once, its cached total must follow
    listCounts.clear();
    await logAdminAction(event, user, {
      action: `torrent.${body.action}`,
      targetType: 'torrent',
      summary: `${body.action === 'merge' ? 'Merged' : 'Split'} ${count} torrents`,
      metadata: { count, ...body },
    });
  }
  return { action: body.action, count };
});
