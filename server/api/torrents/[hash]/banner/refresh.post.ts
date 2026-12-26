import { z } from 'zod';
import { requirePosterEditor } from '../../../../utils/posterAccess';
import { refreshExternalArtwork } from '../../../../utils/artworkRefresh';
import { validateBody } from '../../../../utils/schemas';

const bodySchema = z.object({ token: z.string().min(1).max(2048) });

export default defineEventHandler(async event => refreshExternalArtwork(
  await requirePosterEditor(event),
  'banner',
  (await validateBody(event, bodySchema)).token,
));
