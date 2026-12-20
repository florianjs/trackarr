import { randomBytes } from 'crypto';
import { optimizePoster, PosterError } from '../../../utils/poster';
import { readArtwork, replacePoster, requirePosterEditor } from '../../../utils/posterAccess';

export default defineEventHandler(async (event) => {
  const torrent = await requirePosterEditor(event);
  const input = await readArtwork(event);
  const data = await optimizePoster(input, 'banner').catch((error) => {
    if (error instanceof PosterError) throw createError({ statusCode: 400, message: error.message });
    throw error;
  });
  const name = `banner-${randomBytes(8).toString('hex')}.webp`;
  await replacePoster(torrent.id, { name, data }, 'banner');
  return { banner: name };
});
