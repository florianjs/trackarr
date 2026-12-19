import { and, desc, eq, isNotNull } from 'drizzle-orm';
import { db, schema } from '../../db';
import { requireAuthSession } from '../../utils/adminAuth';

const LIMIT = 24;

/**
 * GET /api/posters/latest (issue #168)
 * Latest approved torrents that have a poster, for the home page slider.
 */
export default defineEventHandler(async (event) => {
  await requireAuthSession(event);
  return db
    .select({ infoHash: schema.torrents.infoHash, name: schema.torrents.name, poster: schema.torrents.poster })
    .from(schema.torrents)
    .where(
      and(
        isNotNull(schema.torrents.poster),
        eq(schema.torrents.isApproved, true),
        eq(schema.torrents.isActive, true)
      )
    )
    .orderBy(desc(schema.torrents.createdAt))
    .limit(LIMIT);
});
