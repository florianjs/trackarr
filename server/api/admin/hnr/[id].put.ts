import { eq } from 'drizzle-orm';
import { db, schema } from '../../../db';
import { requireModeratorSession } from '../../../utils/adminAuth';
import { logAdminAction } from '../../../utils/adminLog';
import { exemptHnr, clearHnr } from '../../../utils/hnr';
import { z } from 'zod';

const actionSchema = z.object({
  action: z.enum(['exempt', 'clear']),
});

export default defineEventHandler(async (event) => {
  const session = await requireModeratorSession(event);

  const id = getRouterParam(event, 'id');
  if (!id) {
    throw createError({ statusCode: 400, message: 'HnR entry ID required' });
  }

  const body = await readBody(event);
  const { action } = actionSchema.parse(body);

  let success = false;
  if (action === 'exempt') {
    success = await exemptHnr(id);
  } else if (action === 'clear') {
    success = await clearHnr(id);
  }

  if (!success) {
    throw createError({ statusCode: 404, message: 'HnR entry not found' });
  }

  const entry = await db.query.hnrTracking.findFirst({
    where: eq(schema.hnrTracking.id, id),
    columns: { userId: true, torrentId: true },
    with: { user: { columns: { username: true } } },
  });
  await logAdminAction(event, session.user, {
    action: action === 'exempt' ? 'hnr.exempt' : 'hnr.clear',
    targetType: 'user',
    targetId: entry?.userId ?? null,
    summary:
      action === 'exempt'
        ? `Exempted ${entry?.user?.username ?? 'a member'} from a hit and run`
        : `Cleared a hit and run of ${entry?.user?.username ?? 'a member'}`,
    metadata: { entryId: id, torrentId: entry?.torrentId ?? null, self: entry?.userId === session.user.id },
  });

  return { success: true, action };
});
