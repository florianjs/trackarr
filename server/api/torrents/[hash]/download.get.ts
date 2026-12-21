import { requireUploader } from '../../../utils/uploaderAuth';
import { requireTorrentDownloads } from '../../../utils/demo';
import { db, schema } from '../../../db';
import { eq } from 'drizzle-orm';
import bencode from 'bencode';
import { personalizeAnnounce, trackerBackupUrls } from '../../../utils/announce';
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
    })
    .from(schema.torrents)
    .where(eq(schema.torrents.infoHash, infoHash))
    .limit(1);

  const torrent = torrents[0];

  const importing = getHeader(event, 'x-trackarr-import') === '1';
  const canAccess =
    torrent && (!importing || torrent.isActive) &&
    (torrent.isApproved ||
      torrent.uploaderId === user.id ||
      user.isAdmin ||
      user.isModerator);

  if (!torrent || !torrent.torrentData || !canAccess) {
    throw createError({
      statusCode: 404,
      message: 'Torrent not found',
    });
  }

  // Inject passkey into torrent data
  let decoded: any;
  try {
    decoded = bencode.decode(torrent.torrentData);
  } catch (err) {
    throw createError({
      statusCode: 500,
      message: 'Failed to decode torrent file',
    });
  }

  // A legacy upload can contain web seeds or other third-party URLs.
  if (importing) decoded = { info: decoded.info };

  // Personalize announce URL (plus backup nodes of a replicated deployment)
  personalizeAnnounce(
    decoded,
    config.public.trackerHttpUrl as string,
    trackerBackupUrls(),
    user.passkey
  );

  // Never touch the info dict here: changing it (e.g. the private flag)
  // changes the info hash, and clients would announce a hash unknown to the
  // tracker ("Torrent not found or inactive", issue #49). Uploads are made
  // private when stored.

  const personalizedData = bencode.encode(decoded);

  // Set headers for download
  setHeader(event, 'Content-Type', 'application/x-bittorrent');
  setHeader(event, 'Content-Disposition', torrentContentDisposition(torrent.name));
  setHeader(event, 'Content-Length', personalizedData.length);

  return personalizedData;
});
