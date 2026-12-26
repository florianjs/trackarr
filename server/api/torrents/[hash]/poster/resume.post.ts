import { z } from 'zod';
import { parseArtworkPreviewToken } from '../../../../utils/artworkRefresh';
import { requirePosterEditor, resumeArtworkEnrichment } from '../../../../utils/posterAccess';
import { validateBody } from '../../../../utils/schemas';

const bodySchema = z.object({ token: z.string().min(1).max(2048) });

/** Explicitly allow later automatic enrichment after a deliberate removal. */
export default defineEventHandler(async event => {
  const torrent = await requirePosterEditor(event);
  const preview = parseArtworkPreviewToken((await validateBody(event, bodySchema)).token);
  if (preview.torrentId !== torrent.id || preview.kind !== 'poster') {
    throw createError({ statusCode: 409, message: 'Artwork changed since its preview' });
  }
  await resumeArtworkEnrichment(torrent.id, 'poster', preview.holdRevision, preview.cacheEpoch);
  return { poster: torrent.poster, enrichmentHeld: false };
});
