import { z } from 'zod';
import { mediaMenu, Player } from '../../../media/session';
import { validateBody } from '../../../utils/schemas';
import { rateLimit } from '../../../utils/rateLimit';
import type { AuthUserState } from '../../../utils/adminAuth';

export default defineEventHandler(async (event) => {
  await rateLimit(event, { windowSec: 60, maxRequests: 12, prefix: 'start-media' });
  const choice = await validateBody(event, z.object({
    index: z.number().int().nonnegative(), percent: z.number().int(), billing: z.enum(['pieces', 'file']),
  }));
  const { userId, policy, source } = await mediaMenu(event);
  const file = source.files[choice.index];
  if (!file || choice.billing !== policy.billing || choice.percent !== policy.percent) {
    throw createError({ statusCode: 409, message: 'Refresh playback settings' });
  }
  const player = new Player(userId, source, file, policy, (event.context.authUser as AuthUserState).sessionVersion);
  return player.prepare(event);
});
