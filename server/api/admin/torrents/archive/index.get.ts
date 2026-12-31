import { requireAdminSession } from '~~/server/utils/adminAuth';
import { rateLimit, RATE_LIMITS } from '~~/server/utils/rateLimit';
import { listArchiveParts } from '~~/server/utils/torrentArchive';

/**
 * GET /api/admin/torrents/archive
 * The ZIP files needed to download every published torrent (admin only)
 */
export default defineEventHandler(async (event) => {
  await rateLimit(event, RATE_LIMITS.admin);
  await requireAdminSession(event);
  return { parts: await listArchiveParts() };
});
