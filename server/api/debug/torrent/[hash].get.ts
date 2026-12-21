import { db, schema } from '../../../db';
import { eq } from 'drizzle-orm';
import bencode from 'bencode';
import { trackerBackupUrls } from '../../../utils/announce';
import { personalizeTorrent } from '../../../utils/torrentDownload';

/**
 * Debug endpoint to inspect torrent file content
 * GET /api/debug/torrent/[hash]
 */
export default defineEventHandler(async (event) => {
  // Admin only: exposes original announce URLs of any torrent
  await requireAdminSession(event);
  const passkey = await requireUserPasskey(event);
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
    })
    .from(schema.torrents)
    .where(eq(schema.torrents.infoHash, infoHash))
    .limit(1);

  const torrent = torrents[0];

  if (!torrent || !torrent.torrentData) {
    throw createError({
      statusCode: 404,
      message: 'Torrent not found',
    });
  }

  // Decode original torrent
  let decoded: any;
  try {
    decoded = bencode.decode(torrent.torrentData);
  } catch (err) {
    throw createError({
      statusCode: 500,
      message: 'Failed to decode torrent file',
    });
  }

  const originalAnnounce = decoded.announce ? Buffer.from(decoded.announce).toString() : null;
  const originalAnnounceList = decoded['announce-list']?.map((tier: any[]) =>
    tier.map((url: Buffer) => Buffer.from(url).toString())
  );
  const originalPrivate = decoded.info?.private;

  const personalizedData = personalizeTorrent(
    torrent.torrentData,
    config.public.trackerHttpUrl as string,
    trackerBackupUrls(),
    passkey
  );
  const reDecoded = bencode.decode(personalizedData);
  const personalizedUrl = Buffer.from(reDecoded.announce).toString();

  return {
    debug: {
      infoHash,
      torrentName: torrent.name,
      userPasskey: passkey,
      trackerBaseUrl: config.public.trackerHttpUrl,
    },
    original: {
      announce: originalAnnounce,
      announceList: originalAnnounceList,
      private: originalPrivate,
    },
    personalized: {
      announce: personalizedUrl,
      announceList: reDecoded['announce-list']?.map((tier: any[]) =>
        tier.map((url: Buffer) => Buffer.from(url).toString())
      ),
      private: reDecoded.info?.private,
    },
    passkeysPresent: {
      inAnnounce: personalizedUrl.includes('passkey='),
      inEncodedAnnounce: personalizedData.includes('passkey='),
    },
  };
});
