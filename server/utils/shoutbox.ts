/**
 * Shoutbox: access checks, channel versions and message loading.
 * Access rules themselves live in shoutboxRules.ts (unit tested).
 */

import { equippedStyles } from './cosmetics';
import { isDemoMode } from './demo';
import { memberStyles } from './trophies';
import { canViewProfileSection } from './profilePrivacy';
import type { H3Event } from 'h3';
import { randomUUID } from 'crypto';
import { and, asc, desc, eq, exists, gt, gte, inArray, isNull, lt, or, sql } from 'drizzle-orm';
import { db, schema } from '../db';
import { redis } from '../redis/client';
import { SETTINGS_KEYS, getSetting, isShoutboxEnabled, setSetting } from './settings';
import { validateParam, uuidSchema } from './schemas';
import { shoutQuotes } from './replies';
import type { AuthUserState } from './adminAuth';
import {
  canDeleteShout,
  canReactChannel,
  canReadChannel,
  canWriteChannel,
  isStaff,
  summarizeReactions,
  type ShoutViewer,
} from './shoutboxRules';

export const SHOUT_PAGE_SIZE = 50;

/** Disabled shoutbox: members get a 404, as if it did not exist */
export async function requireShoutboxEnabled(): Promise<void> {
  if (isDemoMode() || !(await isShoutboxEnabled())) {
    throw createError({ statusCode: 404, message: 'Shoutbox is disabled' });
  }
}

/** Enabled shoutbox + signed-in member, with the role used by channel access */
export async function requireShoutViewer(event: H3Event): Promise<ShoutViewer> {
  const { user } = await requireAuthSession(event);
  await requireShoutboxEnabled();
  // Loaded with the auth state on every request: no extra query per poll
  const { roleId } = event.context.authUser as AuthUserState;
  return {
    id: user.id,
    isAdmin: user.isAdmin,
    isModerator: user.isModerator,
    roleId,
  };
}

const announcementsQuery = (() => {
  const { shoutChannels: c, shoutMessages: m, users } = schema;
  return db
    .select({ channel: c, id: m.id, body: m.body, createdAt: m.createdAt, author: users.username })
    .from(c)
    .innerJoin(m, eq(m.channelId, c.id))
    .innerJoin(users, eq(users.id, m.userId))
    .where(and(eq(c.slug, 'announcements'), eq(users.isAdmin, true), isNull(m.deletedAt), isNull(m.torrentId)))
    .orderBy(desc(m.createdAt))
    .limit(3)
    .prepare('home_announcements');
})();

/** Only the built-in announcements channel, even if an admin renamed it. */
export async function homeAnnouncements(viewer: ShoutViewer, enabled = isShoutboxEnabled()) {
  if (!(await enabled)) return [];
  const rows = await announcementsQuery.execute();

  return rows.flatMap(({ channel, ...message }) =>
    canReadChannel(channel, viewer) ? [{ ...message, channelName: channel.name }] : []
  );
}

// Read on every poll of a channel: compiled once, access is still checked on
// the current row
const channelQuery = db.query.shoutChannels.findFirst({
  where: eq(schema.shoutChannels.id, sql.placeholder('channelId')),
}).prepare('shout_channel');

// Channel names are data, not translations: English like the default locale,
// admins rename them in their own language
const DEFAULT_CHANNELS = [
  { slug: 'general', name: 'General', position: 0, writeAccess: 'members' },
  { slug: 'announcements', name: 'Announcements', position: 1, writeAccess: 'admins' },
] as const;

/**
 * First use: create the general and announcements channels. Done once, so
 * channels an admin deleted do not come back.
 */
export async function ensureDefaultChannels(): Promise<void> {
  if ((await getSetting(SETTINGS_KEYS.SHOUTBOX_SEEDED)) === 'true') return;
  // Slugs are unique: nodes seeding at once insert each channel only once
  await db
    .insert(schema.shoutChannels)
    .values(DEFAULT_CHANNELS.map((c) => ({ id: randomUUID(), ...c })))
    .onConflictDoNothing();
  await setSetting(SETTINGS_KEYS.SHOUTBOX_SEEDED, 'true');
}

/** Channel from the :id param the viewer can read, or 404 */
export async function requireReadableChannel(event: H3Event, viewer: ShoutViewer, param = 'id') {
  const channelId = validateParam(event, param, uuidSchema);
  const channel = await channelQuery.execute({ channelId });
  if (!channel || !canReadChannel(channel, viewer)) {
    throw createError({ statusCode: 404, message: 'Channel not found' });
  }
  return channel;
}

/** Message from the :id param, with its channel, if the viewer can read it */
export async function requireReadableMessage(event: H3Event, viewer: ShoutViewer) {
  const messageId = validateParam(event, 'id', uuidSchema);
  const [row] = await db
    .select({ message: schema.shoutMessages, channel: schema.shoutChannels })
    .from(schema.shoutMessages)
    .innerJoin(schema.shoutChannels, eq(schema.shoutChannels.id, schema.shoutMessages.channelId))
    .where(eq(schema.shoutMessages.id, messageId))
    .limit(1);
  if (!row || !canReadChannel(row.channel, viewer)) {
    throw createError({ statusCode: 404, message: 'Message not found' });
  }
  return row;
}

// ----------------------------------------------------------------------------
// Channel versions: clients poll with the version they hold and get an empty
// answer while nothing changed. Kept in Redis so every app node agrees.
// A random value (not a counter) so a Redis restart never repeats a version.
// ----------------------------------------------------------------------------

const versionKey = (channelId: string) => `shout:ver:${channelId}`;

export async function bumpChannelVersion(channelId: string): Promise<void> {
  await redis.set(versionKey(channelId), randomUUID().slice(0, 8)).catch(() => {});
}

/** Current version, or null when Redis cannot tell (clients then reload) */
export async function getChannelVersion(channelId: string): Promise<string | null> {
  try {
    const version = await redis.get(versionKey(channelId));
    if (version) return version;
    const fresh = randomUUID().slice(0, 8);
    // NX: two nodes initializing at once agree on one value
    await redis.set(versionKey(channelId), fresh, 'NX');
    return (await redis.get(versionKey(channelId))) ?? fresh;
  } catch {
    return null;
  }
}

// ----------------------------------------------------------------------------
// Mutes
// ----------------------------------------------------------------------------

export async function getMutedUntil(userId: string): Promise<Date | null> {
  const mute = await db.query.shoutMutes.findFirst({
    where: and(eq(schema.shoutMutes.userId, userId), gt(schema.shoutMutes.until, new Date())),
    columns: { until: true },
  });
  return mute?.until ?? null;
}

// ----------------------------------------------------------------------------
// Messages
// ----------------------------------------------------------------------------

/** The torrents behind these announcements, as this member may see them */
async function shoutReleases(ids: string[], viewer: ShoutViewer) {
  if (!ids.length) return new Map<string, ShoutRelease>();
  const { torrents: t, users: u, memberPreferences: p } = schema;
  const rows = await db.select({
    id: t.id, name: t.name, infoHash: t.infoHash, uploaderId: u.id, username: u.username,
    privateProfile: p.privateProfile, profilePrivacy: p.profilePrivacy,
  }).from(t).leftJoin(u, eq(u.id, t.uploaderId)).leftJoin(p, eq(p.userId, u.id)).where(inArray(t.id, ids));
  return new Map<string, ShoutRelease>(rows.map((row) => [row.id, {
    name: row.name,
    infoHash: row.infoHash,
    uploader: row.uploaderId && row.username && canViewProfileSection(row, 'uploads', row.uploaderId === viewer.id, isStaff(viewer))
      ? { id: row.uploaderId, username: row.username } : null,
  }]));
}
const OLDER_RELEASES = 500;

/**
 * Announcements still shown between two dates, by message. An open chat keeps
 * older messages than the latest page, so it asks which of these are current.
 * With more than 500, releasesFrom is the date of the oldest one checked.
 */
export async function olderReleases(channelId: string, from: Date, before: Date, viewer: ShoutViewer) {
  const { shoutMessages: m, torrents: t } = schema;
  const rows = await db.select({ id: m.id, torrentId: t.id, createdAt: m.createdAt }).from(m).innerJoin(t, eq(t.id, m.torrentId))
    .where(and(eq(m.channelId, channelId), gte(m.createdAt, from), lt(m.createdAt, before),
      isNull(m.deletedAt), eq(t.isActive, true), eq(t.isApproved, true)))
    .orderBy(desc(m.createdAt)).limit(OLDER_RELEASES + 1);
  const more = rows.length > OLDER_RELEASES;
  if (more) rows.pop();
  const releases = await shoutReleases(rows.map(row => row.torrentId), viewer);
  return {
    releases: Object.fromEntries(rows.map(row => [row.id, releases.get(row.torrentId)])),
    releasesFrom: more ? rows.at(-1)?.createdAt : undefined,
  };
}
interface ShoutRelease { name: string; infoHash: string; uploader: { id: string; username: string } | null }

/**
 * A page of messages, oldest first. Without `before`, the latest page.
 * Deleted messages keep their place but never carry their text.
 */
export async function loadShouts(
  channel: { id: string; readAccess: string; roleIds: string[]; writeAccess: string; reactionsEnabled: boolean },
  viewer: ShoutViewer,
  before?: Date
) {
  const m = schema.shoutMessages;
  const t = schema.torrents;
  const conditions = [
    eq(m.channelId, channel.id),
    // An announcement goes away with its torrent, or while it is withdrawn
    or(isNull(m.torrentId), exists(db.select({ one: sql`1` }).from(t)
      .where(and(eq(t.id, m.torrentId), eq(t.isActive, true), eq(t.isApproved, true))))),
  ];
  if (before) conditions.push(lt(m.createdAt, before));

  const rows = await db
    .select({
      id: m.id,
      userId: m.userId,
      body: m.body,
      replyTo: m.replyTo,
      torrentId: m.torrentId,
      createdAt: m.createdAt,
      deletedAt: m.deletedAt,
      deletedBy: m.deletedBy,
      username: schema.users.username,
      avatarUrl: schema.users.avatarUrl,
      isAdmin: schema.users.isAdmin,
      isModerator: schema.users.isModerator,
      roleColor: schema.roles.color,
    })
    .from(m)
    .innerJoin(schema.users, eq(schema.users.id, m.userId))
    .leftJoin(schema.roles, eq(schema.roles.id, schema.users.roleId))
    .where(and(...conditions))
    .orderBy(desc(m.createdAt))
    .limit(SHOUT_PAGE_SIZE + 1);

  const hasMore = rows.length > SHOUT_PAGE_SIZE;
  const page = rows.slice(0, SHOUT_PAGE_SIZE).reverse();

  const reactionRows =
    page.length > 0
      ? await db
          .select({
            messageId: schema.shoutReactions.messageId,
            userId: schema.shoutReactions.userId,
            emoji: schema.shoutReactions.emoji,
          })
          .from(schema.shoutReactions)
          .where(inArray(schema.shoutReactions.messageId, page.map((r) => r.id)))
          .orderBy(asc(schema.shoutReactions.createdAt))
      : [];
  const reactions = summarizeReactions(reactionRows, viewer.id);

  const authors = [...new Set(page.map(row => row.userId))];
  const [outfits, styles, quotes, releases] = await Promise.all([
    equippedStyles(authors), memberStyles(authors), shoutQuotes(page),
    shoutReleases(page.flatMap(row => row.deletedAt ? [] : row.torrentId ?? []), viewer),
  ]);
  const messages = page.map((row) => {
    const deleted = row.deletedAt !== null;
    const style = styles.get(row.userId);
    const canSeeShowcase = canViewProfileSection(
      { privateProfile: style?.privateProfile, profilePrivacy: style?.profilePrivacy },
      'trophiesShowcase',
      viewer.id === row.userId,
      isStaff(viewer),
    );
    return {
      id: row.id,
      body: deleted ? null : row.body,
      release: row.torrentId ? releases.get(row.torrentId) : undefined,
      quote: !deleted && row.replyTo ? quotes.get(row.replyTo) : undefined,
      createdAt: row.createdAt,
      // Who removed it: the author, or the moderation
      deleted: deleted ? (row.deletedBy === row.userId ? 'author' : 'moderation') : null,
      author: {
        id: row.userId,
        username: row.username,
        avatarUrl: row.avatarUrl,
        color: row.roleColor,
        staffRole: row.isAdmin ? 'admin' : row.isModerator ? 'moderator' : null,
        ...(canSeeShowcase ? {
          outfit: outfits.get(row.userId),
          icon: style?.icon,
          image: style?.image,
        } : {}),
        isStaff: isStaff(row),
      },
      reactions: deleted ? [] : (reactions.get(row.id) ?? []),
      canDelete: !deleted && canDeleteShout(row, viewer),
    };
  });

  return {
    messages,
    hasMore,
    canWrite: canWriteChannel(channel, viewer),
    canReact: canReactChannel(channel, viewer),
    canModerate: isStaff(viewer),
  };
}
