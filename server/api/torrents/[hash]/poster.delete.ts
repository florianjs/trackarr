import { eq } from 'drizzle-orm';
import { db, schema } from '../../../db';
import { deletePosters } from '../../../utils/poster';
import { requirePosterEditor } from '../../../utils/posterAccess';

/** DELETE /api/torrents/:hash/poster: remove the poster (issue #168) */
export default defineEventHandler(async (event) => {
  const torrent = await requirePosterEditor(event);
  await db.update(schema.torrents).set({ poster: null }).where(eq(schema.torrents.id, torrent.id));
  await deletePosters([torrent.poster]);
  return { poster: null };
});
