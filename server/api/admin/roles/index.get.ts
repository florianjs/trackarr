import { db } from '~~/server/db';
import { count } from 'drizzle-orm';
import { roles, users } from '~~/server/db/schema';
import { requireAdminSession } from '~~/server/utils/adminAuth';

export default defineEventHandler(async (event) => {
  await requireAdminSession(event);

  const allRoles = await db.query.roles.findMany({
    orderBy: (r, { asc }) => [asc(r.name)],
  });

  if (getQuery(event).counts !== '1') return allRoles;
  const counts = await db.select({ roleId: users.roleId, total: count() }).from(users).groupBy(users.roleId);
  const byId = new Map(counts.map(row => [row.roleId, row.total]));
  return allRoles.map(role => ({ ...role, members: byId.get(role.id) ?? 0 }));
});
