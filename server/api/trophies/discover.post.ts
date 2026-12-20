import { withTrophyLabel } from '../../db/defaultTrophies';
import { and, eq, notInArray } from 'drizzle-orm';
import { db, schema } from '../../db';
import { rateLimit, RATE_LIMITS } from '../../utils/rateLimit';
import { requireTrophies, trophyProgress } from '../../utils/trophies';
import { progressFor } from '../../../shared/utils/trophies';

export default defineEventHandler(async event => {
  const { user } = await requireAuthSession(event);
  await rateLimit(event, RATE_LIMITS.mutation);
  const { trophies, memberTrophies } = schema;
  return db.transaction(async tx => {
    await requireTrophies(tx);
    const secrets = await tx.select().from(trophies)
      .where(and(eq(trophies.secret, true), eq(trophies.deleted, false), eq(trophies.enabled, true),
        notInArray(trophies.id, tx.select({ id: memberTrophies.trophyId }).from(memberTrophies)
          .where(eq(memberTrophies.userId, user.id))))).for('share');
    if (!secrets.length) return [];
    const progress = await trophyProgress(tx, user.id);
    const earned = secrets.filter(item => progressFor(item, progress).ready);
    if (!earned.length) return [];
    const acquired = await tx.insert(memberTrophies)
      .values(earned.map(item => ({ userId: user.id, trophyId: item.id })))
      .onConflictDoNothing().returning({ id: memberTrophies.trophyId });
    const ids = new Set(acquired.map(row => row.id));
    return earned.filter(item => ids.has(item.id)).map(withTrophyLabel);
  });
});
