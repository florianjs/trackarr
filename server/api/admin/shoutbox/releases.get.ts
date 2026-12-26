import { eq } from 'drizzle-orm';
import { db, schema } from '../../../db';
import { requireAdminSession } from '../../../utils/adminAuth';
import { getShoutReleases } from '../../../utils/shoutReleases';

/**
 * GET /api/admin/shoutbox/releases
 * The channel where new torrents are announced. Null too once it is deleted.
 */
export default defineEventHandler(async (event) => {
  await requireAdminSession(event);
  const config = await getShoutReleases();
  const channel = config && await db.query.shoutChannels.findFirst({
    where: eq(schema.shoutChannels.id, config.channelId), columns: { id: true },
  });
  return { channelId: channel?.id ?? null };
});
