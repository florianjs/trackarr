import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { z } from 'zod';
import { db, schema } from '~~/server/db';
import { requireAdminSession, type AuthUserState } from '~~/server/utils/adminAuth';
import { recordAdminAction } from '~~/server/utils/adminLog';
import { trackerBackupUrls } from '~~/server/utils/announce';
import { requireTorrentDownloads } from '~~/server/utils/demo';
import { rateLimit, RATE_LIMITS } from '~~/server/utils/rateLimit';
import { torrentArchive } from '~~/server/utils/torrentArchive';
import { personalizeTorrent } from '~~/server/utils/torrentDownload';

const querySchema = z.object({
  from: z.string().min(1).max(100),
  to: z.string().min(1).max(100),
  part: z.coerce.number().int().min(1).max(9999).optional(),
});

/**
 * GET /api/admin/torrents/archive/download?from=<id>&to=<id>&part=1
 * One ZIP of published .torrent files, each with the admin's own passkey
 */
export default defineEventHandler(async (event) => {
  requireTorrentDownloads();
  await rateLimit(event, RATE_LIMITS.admin);
  const session = await requireAdminSession(event);
  const { from, to, part } = await getValidatedQuery(event, querySchema.parse);

  const [panic] = await db.select({ isEncrypted: schema.panicState.isEncrypted }).from(schema.panicState).limit(1);
  if (panic?.isEncrypted) {
    throw createError({ statusCode: 503, message: 'Torrent files are encrypted while panic mode is on' });
  }

  const { passkey } = event.context.authUser as AuthUserState;
  const primary = useRuntimeConfig().public.trackerHttpUrl as string;
  const backups = trackerBackupUrls();

  await recordAdminAction(db, event, session.user, {
    action: 'torrent.archive',
    targetType: 'torrent',
    summary: `Downloaded a ZIP of published torrents${part ? ` (part ${part})` : ''}`,
  });

  setHeader(event, 'Content-Type', 'application/zip');
  setHeader(event, 'Content-Disposition', `attachment; filename="torrents${part ? `-${part}` : ''}.zip"`);
  setHeader(event, 'Cache-Control', 'private, no-store');

  // pipeline() stops the queries when the browser leaves, and cuts the
  // connection on an error so that a partial file is not taken for a full one.
  try {
    await pipeline(
      Readable.from(torrentArchive(from, to, (data) => personalizeTorrent(data, primary, backups, passkey)), { objectMode: false }),
      event.node.res
    );
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== 'ERR_STREAM_PREMATURE_CLOSE') {
      console.error('[Archive] Torrent archive interrupted:', (err as Error).message);
    }
  }
});
