import { listPage } from '~~/shared/utils/listPages';
import { count, desc, eq } from 'drizzle-orm';
import { db, schema } from '../../db';
import { redis } from '../../redis/client';
import { getBonusSettings } from '../../utils/settings';

/**
 * GET /api/bonus/me
 * Current user's balance, earning rules and recent ledger entries
 */
export default defineEventHandler(async (event) => {
  const { user } = await requireAuthSession(event);
  const settings = await getBonusSettings();

  const value = getQuery(event).page;
  const slice = listPage(value, 25);
  const where = eq(schema.bonusTransactions.userId, user.id);
  const [account, transactions, seedingNow, total, inventory] = await Promise.all([
    db.query.users.findFirst({
      where: eq(schema.users.id, user.id),
      columns: { bonusPoints: true, avatarUrl: true, canUseGifAvatar: true },
    }),
    db
      .select({
        id: schema.bonusTransactions.id,
        amount: schema.bonusTransactions.amount,
        type: schema.bonusTransactions.type,
        description: schema.bonusTransactions.description,
        createdAt: schema.bonusTransactions.createdAt,
      })
      .from(schema.bonusTransactions)
      .where(where)
      .orderBy(desc(schema.bonusTransactions.createdAt), desc(schema.bonusTransactions.id))
      .limit(slice.limit)
      .offset(slice.offset),
    redis.zcard(`bonus:seeding:${user.id}`).catch(() => 0),
    value == null ? undefined : db.select({ n: count() }).from(schema.bonusTransactions).where(where),
    db.select({ type: schema.memberCosmetics.type, variant: schema.memberCosmetics.variant, equipped: schema.memberCosmetics.equipped })
      .from(schema.memberCosmetics).where(eq(schema.memberCosmetics.userId, user.id)),
  ]);

  return {
    inventory,
    enabled: settings.enabled,
    points: account?.bonusPoints ?? 0,
    avatarUrl: account?.avatarUrl ?? null,
    canUseGifAvatar: account?.canUseGifAvatar ?? false,
    seedingNow,
    rules: {
      pointsPerSeedDay: settings.pointsPerSeedDay,
      maxSeedingTorrents: settings.maxSeedingTorrents,
      pointsPerUpload: settings.pointsPerUpload,
      bountyMinPoints: settings.bountyMinPoints,
    },
    pagination: total && slice.pagination(total[0]?.n ?? 0),
    transactions,
  };
});
