import { requireWatchlistEnabled } from '../../utils/watchlist';
import { and, eq, isNotNull, isNull, lt, lte, or } from 'drizzle-orm';
import { db, schema } from '../../db';
import { rateLimit, RATE_LIMITS } from '../../utils/rateLimit';
import { validateBody } from '../../utils/schemas';
import { watchSeenSchema } from '../../../shared/utils/watchlist';

/** POST /api/watchlist/seen: end of a visit, for the tabs that were opened */
export default defineEventHandler(async (event) => {
  const { user } = await requireAuthSession(event);
  await requireWatchlistEnabled();
  await rateLimit(event, RATE_LIMITS.watchlist);
  const { types, at } = await validateBody(event, watchSeenSchema);
  const seen = new Date(Math.min(Date.parse(at), Date.now()));
  const { watchlist: w } = schema;
  await db.update(w).set({ lastViewedAt: seen }).where(and(
    eq(w.userId, user.id),
    lte(w.createdAt, seen),
    // Two open tabs: the older visit never moves the date back
    or(isNull(w.lastViewedAt), lt(w.lastViewedAt, seen)),
    or(...types.map((type) => isNotNull(type === 'torrent' ? w.torrentId : w.uploaderId))),
  ));
  return { success: true };
});
