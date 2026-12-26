import { previewArtworkImage } from '../../../../utils/artworkRefresh';
import { requirePosterEditor } from '../../../../utils/posterAccess';

export default defineEventHandler(async event => {
  const torrent = await requirePosterEditor(event);
  const data = await previewArtworkImage(torrent, 'banner', getQuery(event).token);
  setHeader(event, 'Content-Type', 'image/webp');
  setHeader(event, 'Cache-Control', 'private, no-store');
  return data;
});
