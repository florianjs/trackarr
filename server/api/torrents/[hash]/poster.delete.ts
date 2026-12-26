import { replacePoster, requirePosterEditor } from '../../../utils/posterAccess';

/** DELETE /api/torrents/:hash/poster: remove the poster (issue #168) */
export default defineEventHandler(async (event) => {
  const torrent = await requirePosterEditor(event);
  await replacePoster(torrent.id, null);
  return { poster: null, enrichmentHeld: true };
});
