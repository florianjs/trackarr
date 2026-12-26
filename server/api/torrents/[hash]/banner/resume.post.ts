import { requirePosterEditor, resumeArtworkEnrichment } from '../../../../utils/posterAccess';

export default defineEventHandler(async event => {
  const torrent = await requirePosterEditor(event);
  await resumeArtworkEnrichment(torrent.id, 'banner');
  return { banner: torrent.banner, enrichmentHeld: false };
});
