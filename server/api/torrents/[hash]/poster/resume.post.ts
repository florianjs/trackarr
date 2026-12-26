import { requirePosterEditor, resumeArtworkEnrichment } from '../../../../utils/posterAccess';

/** Explicitly allow later automatic enrichment after a deliberate removal. */
export default defineEventHandler(async event => {
  const torrent = await requirePosterEditor(event);
  await resumeArtworkEnrichment(torrent.id, 'poster');
  return { poster: torrent.poster, enrichmentHeld: false };
});
