import { requireUploader } from '../../../utils/uploaderAuth';
import { canAccessTorrent, canDownloadTorrent } from '../../../../shared/utils/contentRights';
import { requireTorrentDownloads } from '../../../utils/demo';
import { db, schema } from '../../../db';
import { eq } from 'drizzle-orm';
import { personalizeTorrent } from '../../../utils/torrentDownload';
import { trackerBackupUrls } from '../../../utils/announce';
import { torrentContentDisposition } from '../../../../shared/utils/downloadFilename';

export default defineEventHandler(async (event) => {
  requireTorrentDownloads();
  // Require authentication
  const user = await requireUploader(event);
  const config = useRuntimeConfig();

  const hash = getRouterParam(event, 'hash');

  if (!hash || !/^[a-fA-F0-9]{40}$/.test(hash)) {
    throw createError({
      statusCode: 400,
      message: 'Invalid info hash format',
    });
  }

  const infoHash = hash.toLowerCase();

  // Get torrent from DB
  const torrents = await db
    .select({
      name: schema.torrents.name,
      torrentData: schema.torrents.torrentData,
      isApproved: schema.torrents.isApproved,
      isActive: schema.torrents.isActive,
      uploaderId: schema.torrents.uploaderId,
      downloadRoleIds: schema.torrents.downloadRoleIds,
    })
    .from(schema.torrents)
    .where(eq(schema.torrents.infoHash, infoHash))
    .limit(1);

  const torrent = torrents[0];

  const importing = getHeader(event, 'x-trackarr-import') === '1';
  if (!torrent || !torrent.torrentData || !canAccessTorrent(user, torrent)) {
    throw createError({
      statusCode: 404,
      message: 'Torrent not found',
    });
  }

  if (!canDownloadTorrent(user, torrent)) {
    throw createError({
      statusCode: 403,
      message: 'Your role is not allowed to download this torrent',
    });
  }

  let personalizedData: Buffer;
  try {
    personalizedData = personalizeTorrent(
      torrent.torrentData,
      config.public.trackerHttpUrl as string,
      trackerBackupUrls(),
      user.passkey,
      importing
    );
  } catch (err) {
    throw createError({
      statusCode: 500,
      message: 'Failed to decode torrent file',
    });
  }

  // Set headers for download
  setHeader(event, 'Content-Type', 'application/x-bittorrent');
  setHeader(event, 'Content-Disposition', torrentContentDisposition(torrent.name));
  setHeader(event, 'Content-Length', personalizedData.length);

  return personalizedData;
});
