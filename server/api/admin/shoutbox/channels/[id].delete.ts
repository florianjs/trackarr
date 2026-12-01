import { eq } from 'drizzle-orm';
import { db, schema } from '../../../../db';
import { requireAdminSession } from '../../../../utils/adminAuth';
import { logAdminAction } from '../../../../utils/adminLog';
import { uuidSchema, validateParam } from '../../../../utils/schemas';

/**
 * DELETE /api/admin/shoutbox/channels/:id
 * Removes the channel and its messages
 */
export default defineEventHandler(async (event) => {
  const session = await requireAdminSession(event);
  const id = validateParam(event, 'id', uuidSchema);
  const [deleted] = await db
    .delete(schema.shoutChannels)
    .where(eq(schema.shoutChannels.id, id))
    .returning({ name: schema.shoutChannels.name });

  if (deleted) {
    await logAdminAction(event, session.user, {
      action: 'shoutbox.channel.delete',
      targetType: 'shout_channel',
      targetId: id,
      summary: `Deleted the shoutbox channel "${deleted.name}" and its messages`,
    });
  }

  return { ok: true };
});
