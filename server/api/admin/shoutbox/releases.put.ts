import { eq } from 'drizzle-orm';
import { z } from 'zod';
import { db, schema } from '../../../db';
import { requireAdminSession } from '../../../utils/adminAuth';
import { logAdminAction } from '../../../utils/adminLog';
import { uuidSchema, validateBody } from '../../../utils/schemas';
import { getShoutReleases, setShoutReleases } from '../../../utils/shoutReleases';

const bodySchema = z.object({ channelId: uuidSchema.nullable() }).strict();

/**
 * PUT /api/admin/shoutbox/releases
 * Choose the channel where new torrents are announced, or none
 */
export default defineEventHandler(async (event) => {
  const session = await requireAdminSession(event);
  const { channelId } = await validateBody(event, bodySchema);
  const channel = channelId ? await db.query.shoutChannels.findFirst({
    where: eq(schema.shoutChannels.id, channelId), columns: { name: true },
  }) : null;
  if (channelId && !channel) throw createError({ statusCode: 404, message: 'Channel not found' });
  // Saving the same channel again must not skip what is about to be announced
  if ((await getShoutReleases())?.channelId !== (channelId ?? undefined)) {
    await setShoutReleases(channelId);
    await logAdminAction(event, session.user, {
      action: 'settings.shoutbox.update',
      targetType: 'settings',
      summary: channel ? `New torrents are announced in the shoutbox channel "${channel.name}"` : 'New torrents are no longer announced in the shoutbox',
      metadata: { releasesChannel: channelId },
    });
  }
  return { channelId };
});
