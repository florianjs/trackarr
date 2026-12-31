import { z } from 'zod';
import { rateLimit, RATE_LIMITS } from '../../../utils/rateLimit';
import { infoHashSchema, validateBody, validateParam } from '../../../utils/schemas';
import { thankUploader } from '../../../utils/torrentSupport';

const thanksSchema = z.object({ uploaderId: z.string().min(1) });

export default defineEventHandler(async (event) => {
  const { user } = await requireAuthSession(event);
  await rateLimit(event, RATE_LIMITS.mutation);
  const infoHash = validateParam(event, 'hash', infoHashSchema);
  const { uploaderId } = await validateBody(event, thanksSchema);
  return thankUploader(infoHash, user.id, uploaderId);
});
