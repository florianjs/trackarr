import type { H3Event } from 'h3';
import { and, desc, eq, sql } from 'drizzle-orm';
import { db, schema } from '../db';
import { getStatsMany, type TorrentStats } from '../redis/cache';
import { getUserActivity } from '../redis/userActivity';
import { sanitizeRichText } from '../utils/sanitize';
import { homePosters } from '../utils/homePosters';
import { getAppearance, getBonusSettings, getWelcomeMessage } from '../utils/settings';

// Only the statement templates are shared. Bind the member on every call
// and read the current catalogue and moderation state on every render.
const { users, hnrTracking } = schema;
const accountQuery = db.select({
  bonusPoints: users.bonusPoints,
  uploaded: users.uploaded,
  downloaded: users.downloaded,
  createdAt: users.createdAt,
  hnr: sql<number>`(select count(*)::int from ${hnrTracking}
    where ${hnrTracking.userId} = ${sql.placeholder('userId')} and ${hnrTracking.isHnr})`,
}).from(users).where(eq(users.id, sql.placeholder('userId'))).limit(1).prepare('dashboard_account');

const latestQuery = db.query.torrents.findMany({
  where: and(eq(schema.torrents.isActive, true), eq(schema.torrents.isApproved, true)),
  columns: { infoHash: true, name: true, size: true, createdAt: true },
  with: { category: { columns: { name: true } } },
  orderBy: [desc(schema.torrents.createdAt)],
  limit: 8,
}).prepare('dashboard_latest');

const bountiesQuery = db.query.bounties.findMany({
  where: eq(schema.bounties.status, 'open'),
  columns: { id: true, title: true, totalPoints: true },
  orderBy: [desc(schema.bounties.totalPoints)],
  limit: 5,
}).prepare('dashboard_bounties');

const topicsQuery = db.query.forumTopics.findMany({
  columns: { id: true, title: true, updatedAt: true },
  with: {
    author: { columns: { username: true } },
    category: { columns: { name: true } },
  },
  orderBy: [desc(schema.forumTopics.updatedAt)],
  limit: 5,
}).prepare('dashboard_topics');

export default defineEventHandler(event => readDashboard(event, getQuery(event).home === '1'));

export async function readDashboard(event: H3Event, includePosters: boolean) {
  const { user } = await requireAuthSession(event);

  const [[account], activity, bonus, welcome, latest, bounties, topics, posters] =
    await Promise.all([
      accountQuery.execute({ userId: user.id }),
      getUserActivity(user.id).catch(() => ({ seeding: 0, leeching: 0 })),
      getBonusSettings(),
      getWelcomeMessage(),
      latestQuery.execute(),
      bountiesQuery.execute(),
      topicsQuery.execute(),
      // A poster outage must not replace real balances and HnR with zeros.
      includePosters
        ? getAppearance().then(({ home }) => homePosters(home)).catch(() => undefined)
        : undefined,
    ]);

  // Without Redis the page still renders, with empty swarm counts
  const stats = await getStatsMany(latest.map((t) => t.infoHash)).catch(
    () => new Map<string, TorrentStats>()
  );

  return {
    posters,
    account: {
      uploaded: account?.uploaded ?? 0,
      downloaded: account?.downloaded ?? 0,
      memberSince: account?.createdAt ?? null,
      points: bonus.enabled ? (account?.bonusPoints ?? 0) : null,
      seeding: activity.seeding,
      leeching: activity.leeching,
      hnr: account?.hnr ?? 0,
    },
    // Admin-written note (Admin > Branding), rendered as rich text
    welcomeMessage: welcome.trim() ? sanitizeRichText(welcome) : null,
    latest: latest.map((t) => ({
      ...t,
      category: t.category?.name ?? null,
      seeders: stats.get(t.infoHash)?.seeders ?? 0,
      leechers: stats.get(t.infoHash)?.leechers ?? 0,
    })),
    bounties: bonus.enabled ? bounties : [],
    topics: topics.map((t) => ({
      id: t.id,
      title: t.title,
      updatedAt: t.updatedAt,
      author: t.author?.username ?? null,
      category: t.category?.name ?? null,
    })),
  };
}
