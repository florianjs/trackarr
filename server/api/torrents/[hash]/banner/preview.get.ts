import { requirePosterEditor } from '../../../../utils/posterAccess';
import { previewExternalArtwork } from '../../../../utils/artworkRefresh';

export default defineEventHandler(async event => previewExternalArtwork(
  await requirePosterEditor(event),
  'banner',
));
