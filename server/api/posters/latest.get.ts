import { releaseExcerpt } from '../../../shared/utils/homeExcerpt';
import { and, desc, eq, isNotNull, or, sql } from 'drizzle-orm';
import { db, schema } from '../../db';
import { getAppearance } from '../../utils/settings';
import { requireAuthSession } from '../../utils/adminAuth';

const LIMIT = 24;

/**
 * GET /api/posters/latest (issue #168)
 * Latest approved torrents that have a poster or banner, for the home page slider.
 */
export default defineEventHandler(async (event) => {
  await requireAuthSession(event);
  const { home } = await getAppearance();
  const include = getQuery(event).include;
  const selected = typeof include === 'string' && /^[a-f0-9]{40}$/.test(include)
    ? include : home.source === 'manual' ? home.bannerHash : undefined;
  const query = () => db
    .select({
      infoHash: schema.torrents.infoHash,
      name: schema.torrents.name,
      description: sql<string | null>`left(${schema.torrents.description}, 1200)`,
      poster: schema.torrents.poster,
      banner: schema.torrents.banner,
      size: schema.torrents.size,
      category: schema.categories.name,
    })
    .from(schema.torrents)
    .leftJoin(schema.categories, eq(schema.categories.id, schema.torrents.categoryId));
  const visible = and(
    or(isNotNull(schema.torrents.poster), isNotNull(schema.torrents.banner)),
    eq(schema.torrents.isApproved, true),
    eq(schema.torrents.isActive, true)
  );
  const rows = await query().where(visible).orderBy(desc(schema.torrents.createdAt)).limit(LIMIT);
  // Keep a pinned banner working even after it leaves the latest releases.
  if (selected && !rows.some(row => row.infoHash === selected)) {
    const [pinned] = await query().where(and(visible, eq(schema.torrents.infoHash, selected))).limit(1);
    if (pinned) rows.push(pinned);
  }
  return rows.map(row => ({ ...row, description: releaseExcerpt(row.description), pinned: row.infoHash === selected }));
});
