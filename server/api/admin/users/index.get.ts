import { db } from '~~/server/db';
import { users } from '~~/server/db/schema';
import { requireModeratorSession } from '~~/server/utils/adminAuth';
import { escapeLike } from '~~/server/utils/validation';
import { listPage } from '~~/shared/utils/listPages';
import { and, asc, count, desc, eq, ilike } from 'drizzle-orm';

export default defineEventHandler(async (event) => {
  const session = await requireModeratorSession(event);
  const query = getQuery(event);
  const search = typeof query.search === 'string' ? query.search.trim() : '';

  const slice = listPage(query.page, 10);
  // The paginated admin directory is opt-in. Keep moderator lookups search-only.
  const directory = session.user.isAdmin && query.directory === '1' && query.page != null;
  if ((!search && !directory) || search.length > 50) {
    return query.page == null ? [] : { data: [], pagination: slice.pagination(0) };
  }

  const where = and(
    search ? ilike(users.username, `%${escapeLike(search)}%`) : undefined,
    directory && query.filter === 'moderators' ? eq(users.isModerator, true) : undefined,
    directory && query.filter === 'admins' ? eq(users.isAdmin, true) : undefined,
    directory && query.filter === 'banned' ? eq(users.isBanned, true) : undefined,
    directory && typeof query.role === 'string' && query.role ? eq(users.roleId, query.role) : undefined,
  );
  const results = await db.query.users.findMany({
    where,
    orderBy: search ? [asc(users.username), asc(users.id)] : [desc(users.createdAt), desc(users.id)],
    limit: slice.limit,
    offset: slice.offset,
    columns: {
      id: true,
      username: true,
      isAdmin: true,
      isModerator: true,
      isBanned: true,
      roleId: true,
      roleManual: true,
      lastIp: !directory && session.user.isAdmin,
      avatarUrl: true,
      createdAt: true,
    },
  });

  if (query.page == null) return results;
  const [total] = await db.select({ n: count() }).from(users).where(where);
  return { data: results, pagination: slice.pagination(total?.n ?? 0) };
});
