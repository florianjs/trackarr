import { z } from 'zod';
import { rateLimit, RATE_LIMITS } from '../../../utils/rateLimit';
import { infoHashSchema, validateBody, validateParam } from '../../../utils/schemas';
import { donateToUploader } from '../../../utils/torrentSupport';

const donationSchema = z.object({ uploaderId: z.string().min(1), points: z.number() });

export default defineEventHandler(async (event) => {
  const { user } = await requireAuthSession(event);
  await rateLimit(event, RATE_LIMITS.mutation);
  const infoHash = validateParam(event, 'hash', infoHashSchema);
  const { uploaderId, points } = await validateBody(event, donationSchema);
  return donateToUploader(infoHash, user.id, uploaderId, points);
});
