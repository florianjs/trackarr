import { SETTINGS_KEYS, getSetting, getSettingFresh } from './settings';
import { sql, countDistinct, and, count, eq, inArray, asc } from 'drizzle-orm';
import { db } from '../db';
import { users, torrentComments, bonusTransactions, memberPreferences, trophies, memberTrophies, forumPosts, forumTopics, bounties, torrents, memberDailyActivity } from '../db/schema';
import { defaultTrophies, withTrophyLabel } from '../db/defaultTrophies';
import { ratioProgress, type Progress } from '../../shared/utils/trophies';
import type { PartialProfilePrivacy } from '../../shared/utils/profilePrivacy';
import { computeStreaks, parseThresholdSeconds } from '../../shared/utils/quests';
import type { Tx } from './bonus';

export async function trophiesEnabled(conn: typeof db | Tx = db) {
  return (await getSettingFresh(SETTINGS_KEYS.TROPHIES_ENABLED, conn)) !== 'false';
}

export async function requireTrophies(conn: typeof db | Tx = db) {
  if (!await trophiesEnabled(conn)) throw createError({ statusCode: 404 });
}

export async function trophyCatalogue(includeDisabled = false) {
  // A retired default stays in the table so it cannot reappear on restart.
  const [seed] = await db.select({ id: trophies.id }).from(trophies).where(eq(trophies.id, defaultTrophies.at(-1)!.id));
  if (!seed) await db.insert(trophies).values(defaultTrophies).onConflictDoNothing();
  const items = await db.select().from(trophies).where(and(eq(trophies.deleted, false), includeDisabled ? undefined : eq(trophies.enabled, true))).orderBy(asc(trophies.icon), asc(trophies.id));
  return items.map(withTrophyLabel);
}

export async function trophyProgress(conn: typeof db | Tx, id: string): Promise<Progress> {
  const [[account], [uploads], [posts], [topics], [filled], [comments], [purchases], seedDays, threshold] = await Promise.all([
    conn.select({ up: users.uploaded, down: users.downloaded, joined: users.createdAt,
      avatar: users.avatarUrl, filters: memberPreferences.filters, bio: memberPreferences.bio,
    }).from(users).leftJoin(memberPreferences, eq(memberPreferences.userId, users.id)).where(eq(users.id, id)),
    conn.select({ n: count(), categories: countDistinct(torrents.categoryId) }).from(torrents).where(and(eq(torrents.uploaderId, id), eq(torrents.isApproved, true))),
    conn.select({ n: count(), night: sql<number>`count(*) filter (where extract(hour from ${forumPosts.createdAt}) < 5)::int` }).from(forumPosts).where(eq(forumPosts.authorId, id)),
    conn.select({ n: count() }).from(forumTopics).where(eq(forumTopics.authorId, id)),
    conn.select({ n: count() }).from(bounties).where(and(eq(bounties.filledById, id), eq(bounties.status, 'filled'))),
    conn.select({ n: count() }).from(torrentComments).where(eq(torrentComments.authorId, id)),
    conn.select({ n: count() }).from(bonusTransactions).where(and(eq(bonusTransactions.userId, id), eq(bonusTransactions.type, 'purchase'))),
    conn.select({ day: memberDailyActivity.day, seedSeconds: memberDailyActivity.seedSeconds })
      .from(memberDailyActivity).where(eq(memberDailyActivity.userId, id)),
    getSetting(SETTINGS_KEYS.STREAK_THRESHOLD_SECONDS, conn),
  ]);
  if (!account) throw createError({ statusCode: 404 });
  return {
    avatar: account.avatar ? 1 : 0, bio: account.bio?.length ?? 0,
    filters: Array.isArray(account.filters) ? account.filters.length : 0, night: posts!.night,
    comments: comments!.n, purchases: purchases!.n, categories: uploads!.categories,
    gib: account.up / 2 ** 30, uploads: uploads!.n, posts: posts!.n, topics: topics!.n, bounties: filled!.n,
    ratio: ratioProgress(account.up, account.down),
    streak: computeStreaks(seedDays, parseThresholdSeconds(threshold), Date.now()).longest,
    days: Math.max(0, Math.floor((Date.now() - account.joined.getTime()) / 86400000)),
  };
}

export async function ownedTrophies(conn: typeof db | Tx, id: string) {
  const items = await conn.select({ id: trophies.id, name: trophies.name, icon: trophies.icon, image: trophies.image })
    .from(memberTrophies).innerJoin(trophies, eq(trophies.id, memberTrophies.trophyId))
    .where(and(eq(memberTrophies.userId, id), eq(trophies.deleted, false), eq(trophies.enabled, true)))
    .orderBy(asc(trophies.icon));
  return items.map(withTrophyLabel);
}

export async function memberStyles(ids: string[]) {
  if (!ids.length) return new Map<string, { privateProfile: boolean; profilePrivacy: PartialProfilePrivacy; title?: { name: string; nameKey?: string }; icon?: number; image?: string | null }>();
  const prefs = await db.select({
    id: memberPreferences.userId, privateProfile: memberPreferences.privateProfile,
    profilePrivacy: memberPreferences.profilePrivacy,
    titleId: memberPreferences.titleId, frameId: memberPreferences.frameId,
  }).from(memberPreferences).where(inArray(memberPreferences.userId, ids));
  const equipped = [...new Set(prefs.flatMap(p => [p.titleId, p.frameId]).filter((id): id is string => !!id))];
  const items = equipped.length && await trophiesEnabled() ? await db.select().from(trophies)
    .where(and(inArray(trophies.id, equipped), eq(trophies.deleted, false), eq(trophies.enabled, true))) : [];
  const byId = new Map(items.map(item => [item.id, withTrophyLabel(item)]));
  return new Map(prefs.map(p => [p.id, {
    privateProfile: p.privateProfile, profilePrivacy: p.profilePrivacy,
    title: byId.get(p.titleId ?? ''), icon: byId.get(p.frameId ?? '')?.icon, image: byId.get(p.frameId ?? '')?.image,
  }]));
}
