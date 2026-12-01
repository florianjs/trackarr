import { randomUUID } from 'crypto';
import { db, schema } from '../../../../db';
import { requireAdminSession } from '../../../../utils/adminAuth';
import { logAdminAction } from '../../../../utils/adminLog';
import { validateBody } from '../../../../utils/schemas';
import { channelSlug } from '../../../../utils/shoutboxRules';
import { channelSchema } from '../../../../utils/shoutboxSchemas';

/**
 * POST /api/admin/shoutbox/channels
 */
export default defineEventHandler(async (event) => {
  const session = await requireAdminSession(event);
  const input = await validateBody(event, channelSchema);

  const base = channelSlug(input.name) || 'channel';
  const id = randomUUID();
  const [created] = await db
    .insert(schema.shoutChannels)
    .values({
      id,
      // Unique even when two channels share a name
      slug: `${base}-${id.slice(0, 6)}`,
      ...input,
      description: input.description || null,
      roleIds: input.readAccess === 'roles' ? input.roleIds : [],
    })
    .returning();

  await logAdminAction(event, session.user, {
    action: 'shoutbox.channel.create',
    targetType: 'shout_channel',
    targetId: id,
    summary: `Created the shoutbox channel "${input.name}"`,
    metadata: { readAccess: input.readAccess, writeAccess: input.writeAccess },
  });

  return created;
});
