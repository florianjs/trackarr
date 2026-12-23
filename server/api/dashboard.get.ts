import type { H3Event } from 'h3';
import { and, desc, eq, sql } from 'drizzle-orm';
import { db, schema } from '../db';
import { getStatsMany, type TorrentStats } from '../redis/cache';
import { getUserActivity } from '../redis/userActivity';
import { homeSections } from '../../shared/utils/appearance';
import { SWARM_POOL, filteredTorrents, latestTorrents } from '../utils/homeTorrents';
import { blockOptions } from '../../shared/utils/homeOptions';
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

const bountiesQuery = db.query.bounties.findMany({
  where: eq(schema.bounties.status, 'open'),
  columns: { id: true, title: true, totalPoints: true },
  orderBy: [desc(schema.bounties.totalPoints)],
  limit: sql.placeholder('limit'),
}).prepare('dashboard_bounties');

const topicsQuery = db.query.forumTopics.findMany({
  columns: { id: true, title: true, updatedAt: true },
  with: {
    author: { columns: { username: true } },
    category: { columns: { name: true } },
  },
  orderBy: [desc(schema.forumTopics.updatedAt)],
  limit: sql.placeholder('limit'),
}).prepare('dashboard_topics');

/** How many rows the published page needs. The editor tries any setting: all of them. */
async function listLimits(published: boolean) {
  if (!published) return { latest: SWARM_POOL, bounties: 15, forum: 15 };
  const rows = homeSections((await getAppearance()).home);
  const count = <B extends 'latest' | 'bounties' | 'forum'>(id: B) => blockOptions(id, rows.find((row) => row.id === id)?.options).count;
  const swarm = rows.some((row) => row.visible && (row.id === 'popular' || row.id === 'rescue'));
  return { latest: swarm ? SWARM_POOL : count('latest'), bounties: count('bounties'), forum: count('forum') };
}

export default defineEventHandler(event => readDashboard(event, getQuery(event).home === '1'));

export async function readDashboard(event: H3Event, includePosters: boolean) {
  const { user } = await requireAuthSession(event);
  const limits = await listLimits(includePosters);

  const [[account], activity, bonus, welcome, latest, bounties, topics, posters, lists] =
    await Promise.all([
      accountQuery.execute({ userId: user.id }),
      getUserActivity(user.id).catch(() => ({ seeding: 0, leeching: 0 })),
      getBonusSettings(),
      getWelcomeMessage(),
      latestTorrents(limits.latest),
      bountiesQuery.execute({ limit: limits.bounties }),
      topicsQuery.execute({ limit: limits.forum }),
      // A poster outage must not replace real balances and HnR with zeros.
      includePosters
        ? getAppearance().then(({ home }) => homePosters(home)).catch(() => undefined)
        : undefined,
      includePosters
        ? getAppearance().then(({ home }) => filteredTorrents(home)).catch(() => undefined)
        : undefined,
    ]);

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
    latest,
    lists,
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
