import { and, eq, sql } from 'drizzle-orm';
import { db, schema } from '../../db';
import { rateLimit, RATE_LIMITS } from '../../utils/rateLimit';
import { validateBody } from '../../utils/schemas';
import { requireWatchlistEnabled, isHidden, visibleTo } from '../../utils/watchlist';
import { WATCHLIST_LIMIT, watchTargetSchema } from '../../../shared/utils/watchlist';

/** POST /api/watchlist: save a torrent or follow an uploader. Safe to repeat. */
export default defineEventHandler(async (event) => {
  const { user } = await requireAuthSession(event);
  await requireWatchlistEnabled();
  await rateLimit(event, RATE_LIMITS.watchlist);
  const { targetType, targetId } = await validateBody(event, watchTargetSchema);
  const { watchlist: w, torrents: t, users: u, memberPreferences: p } = schema;

  let target: { torrentId: string } | { uploaderId: string };
  if (targetType === 'torrent') {
    // A hidden torrent answers like a missing one
    const [row] = await db.select({ id: t.id }).from(t).where(and(eq(t.infoHash, targetId), visibleTo(user))).limit(1);
    if (!row) throw createError({ statusCode: 404, message: 'Torrent not found' });
    target = { torrentId: row.id };
  } else {
    if (targetId === user.id) throw createError({ statusCode: 400, message: 'You cannot follow yourself' });
    const [row] = await db.select({ id: u.id, hidden: isHidden }).from(u)
      .leftJoin(p, eq(p.userId, u.id)).where(eq(u.id, targetId)).limit(1);
    if (!row) throw createError({ statusCode: 404, message: 'User not found' });
    if (row.hidden) throw createError({ statusCode: 403, message: 'Private profile' });
    target = { uploaderId: row.id };
  }

  const mine = and(eq(w.userId, user.id),
    'torrentId' in target ? eq(w.torrentId, target.torrentId) : eq(w.uploaderId, target.uploaderId));
  const find = async () => (await db.select({ id: w.id }).from(w).where(mine).limit(1))[0];
  const existing = await find();
  if (existing) return existing;

  const [total] = await db.select({ count: sql<number>`count(*)::int` }).from(w).where(eq(w.userId, user.id));
  if ((total?.count ?? 0) >= WATCHLIST_LIMIT) {
    throw createError({ statusCode: 409, message: 'Watchlist is full' });
  }
  const [added] = await db.insert(w).values({ id: crypto.randomUUID(), userId: user.id, ...target })
    .onConflictDoNothing().returning({ id: w.id });
  // Another tab added it in between
  const row = added ?? await find();
  if (!row) throw createError({ statusCode: 409, message: 'Watchlist changed, try again' });
  return row;
});
