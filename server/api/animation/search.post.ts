import { z } from 'zod';
import { animationProviders } from '../../../shared/utils/animation';
import { requireAuthSession } from '../../utils/adminAuth';
import { searchAnimation } from '../../utils/animationPosters';
import { rateLimit, RATE_LIMITS } from '../../utils/rateLimit';
import { validateBody } from '../../utils/schemas';

const schema = z.object({
  source: z.enum(animationProviders),
  q: z.string().trim().min(1).max(200),
});

// Keep search terms out of access logs and limit this lookup to signed-in members.
export default defineEventHandler(async event => {
  await rateLimit(event, RATE_LIMITS.search);
  await requireAuthSession(event);
  const { source, q } = await validateBody(event, schema);
  return searchAnimation(source, q);
});
