import { db, schema } from '../../../db';
import { and, eq } from 'drizzle-orm';
import { z } from 'zod';
import { validateBody, validateParam, infoHashSchema } from '../../../utils/schemas';
import { ownedOrStaff, torrentChanged } from '../../../utils/torrentWriter';
import { replaceTorrentTags, torrentTagIdsSchema } from '../../../utils/torrentTags';

const updateTagsSchema = z.object({
  tagIds: torrentTagIdsSchema,
});

export default defineEventHandler(async (event) => {
  const { user } = await requireAuthSession(event);

  const infoHash = validateParam(event, 'hash', infoHashSchema);

  // Get torrent
  const torrent = await db.query.torrents.findFirst({
    where: eq(schema.torrents.infoHash, infoHash),
    columns: { id: true, uploaderId: true },
  });

  if (!torrent) {
    throw createError({ statusCode: 404, message: 'Torrent not found' });
  }

  // Only uploader or admin/mod can update tags
  if (torrent.uploaderId !== user.id && !user.isAdmin && !user.isModerator) {
    throw createError({ statusCode: 403, message: 'Not authorized' });
  }

  const { tagIds } = await validateBody(event, updateTagsSchema);

  await db.transaction(async tx => {
    const [held] = await tx.select({ id: schema.torrents.id }).from(schema.torrents)
      .where(and(eq(schema.torrents.id, torrent.id), ownedOrStaff(user))).for('update');
    if (!held) throw torrentChanged();
    await replaceTorrentTags(tx, held.id, tagIds);
  });

  // Fetch updated tags
  const updatedTags = await db.query.torrentTags.findMany({
    where: eq(schema.torrentTags.torrentId, torrent.id),
    with: { tag: true },
  });

  return {
    success: true,
    tags: updatedTags.map((tt) => tt.tag),
  };
});
