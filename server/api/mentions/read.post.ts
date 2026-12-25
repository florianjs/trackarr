import { z } from 'zod';
import { markMentionsRead } from '../../utils/mentions';
import { uuidSchema, validateBody } from '../../utils/schemas';

/**
 * POST /api/mentions/read
 * The member saw their list, whose newest mention is `last`. One that arrived
 * since then stays new.
 */
export default defineEventHandler(async (event) => {
  const { user } = await requireAuthSession(event);
  const { last } = await validateBody(event, z.object({ last: uuidSchema }));
  await markMentionsRead(user.id, last);
  return { ok: true };
});
