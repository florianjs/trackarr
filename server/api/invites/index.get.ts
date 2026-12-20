import { listPage } from '~~/shared/utils/listPages';
import { db, schema } from '../../db';
import { count, eq } from 'drizzle-orm';

export default defineEventHandler(async (event) => {
  const { user } = await requireAuthSession(event);

  const value = getQuery(event).page;
  const slice = listPage(value, 12);
  const where = eq(schema.invitations.createdBy, user.id);
  const invites = await db.query.invitations.findMany({
    where,
    ...(value != null && { limit: slice.limit, offset: slice.offset }),
    with: {
      usedByUser: {
        columns: { id: true, username: true },
      },
    },
    orderBy: (i, { desc }) => [desc(i.createdAt), desc(i.id)],
  });

  // Get user's remaining invites
  const userData = await db.query.users.findFirst({
    where: eq(schema.users.id, user.id),
    columns: { invitesRemaining: true },
  });

  const [total] = value == null ? [] : await db.select({ n: count() }).from(schema.invitations).where(where);
  return {
    pagination: total && slice.pagination(total.n),
    invites,
    remaining: userData?.invitesRemaining || 0,
  };
});
