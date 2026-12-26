import { requireWatchlistEnabled } from '../../utils/watchlist';
import { and, eq } from 'drizzle-orm';
import { db, schema } from '../../db';
import { rateLimit, RATE_LIMITS } from '../../utils/rateLimit';

/** DELETE /api/watchlist/:id. Someone else's row is left alone, without saying so. */
export default defineEventHandler(async (event) => {
  const { user } = await requireAuthSession(event);
  await requireWatchlistEnabled();
  await rateLimit(event, RATE_LIMITS.watchlist);
  const { watchlist: w } = schema;
  await db.delete(w).where(and(eq(w.id, getRouterParam(event, 'id') ?? ''), eq(w.userId, user.id)));
  return { success: true };
});
