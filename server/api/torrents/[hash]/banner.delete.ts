import { replacePoster, requirePosterEditor } from '../../../utils/posterAccess';

export default defineEventHandler(async (event) => {
  const torrent = await requirePosterEditor(event);
  await replacePoster(torrent.id, null, 'banner');
  return { banner: null, enrichmentHeld: true };
});
