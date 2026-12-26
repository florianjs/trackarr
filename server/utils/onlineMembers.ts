import { and, eq, inArray, isNull, notExists, or, sql } from 'drizzle-orm';
import { customPresenceEnabled } from './pagePresence';
import { parseAppearance } from '../../shared/utils/appearance';
import { blockOptions } from '../../shared/utils/homeOptions';
import { db, schema } from '../db';
import { redis } from '../redis/client';
import { getAppearance, getSettingFresh, SETTINGS_KEYS } from './settings';

const KEY = 'home:online';
const WINDOW_SECONDS = 120;
// Bound the database query even on busy sites. Allow for hidden accounts.
const CANDIDATES = 150;

// The member bar polls while visible, including on pages other than home.
// Store one short-lived entry per account, never an IP or a browsing history.
export async function recordPresence(userId: string) {
  const { home } = await getAppearance();
  if (!home.sections?.some(row => row.id === 'online' && row.visible) && !(await customPresenceEnabled())) return;
  const now = Date.now();
  await redis.multi()
    .zremrangebyscore(KEY, 0, now - WINDOW_SECONDS * 1000)
    .zadd(KEY, now, userId)
    .expire(KEY, WINDOW_SECONDS)
    .exec();
}

export async function onlineMembers(viewerId: string) {
  // A stale tab or a draft must not expose names after the block is disabled.
  const { home } = parseAppearance(await getSettingFresh(SETTINGS_KEYS.APPEARANCE));
  const row = home.sections?.find(item => item.id === 'online' && item.visible);
  if (!row) return [];
  const { count } = blockOptions('online', row.options);
  return visibleMembers(viewerId, count);
}

export async function visibleMembers(viewerId: string, count: number) {
  const cutoff = Date.now() - WINDOW_SECONDS * 1000;
  const recent = await redis.zrange(KEY, -CANDIDATES, -1, 'WITHSCORES');
  const ids = recent.filter((_, i) => i % 2 === 0 && Number(recent[i + 1]) > cutoff);
  if (!ids.length) return [];

  const { users, memberPreferences: prefs, userBlocks: blocks } = schema;
  const visible = await db.select({ id: users.id, username: users.username })
    .from(users)
    .leftJoin(prefs, eq(prefs.userId, users.id))
    .where(and(
      inArray(users.id, ids),
      eq(users.isBanned, false), eq(users.ipHold, false), eq(users.paymentPending, false),
      or(isNull(prefs.userId), and(
        eq(prefs.privateProfile, false),
        // Being listed here tells when they were last seen
        sql`coalesce(${prefs.profilePrivacy}->>'lastSeen', 'members') = 'members'`,
      )),
      notExists(db.select({ id: blocks.blockerId }).from(blocks).where(or(
        and(eq(blocks.blockerId, viewerId), eq(blocks.blockedId, users.id)),
        and(eq(blocks.blockedId, viewerId), eq(blocks.blockerId, users.id)),
      ))),
    ));
  // Keep the most recent members, but don't reorder the links on every poll.
  const byId = new Map(visible.map(member => [member.id, member]));
  return ids.flatMap(id => byId.get(id) ?? []).slice(-count)
    .sort((a, b) => a.username.localeCompare(b.username));
}
