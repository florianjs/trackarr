import { and, desc, eq, inArray, isNotNull, or, sql } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import { db, schema } from '../db';
import { getSettingFresh, SETTINGS_KEYS } from './settings';

export async function requireWatchlistEnabled() {
  if (await getSettingFresh(SETTINGS_KEYS.WATCHLIST_ENABLED) === 'false') {
    throw createError({ statusCode: 404, message: 'Watchlist unavailable' });
  }
}

const { watchlist: w, torrents: t, users: u, memberPreferences: p } = schema;
const published = and(eq(t.isActive, true), eq(t.isApproved, true));

/** When members could first see a release: approval can come days after the upload */
const publishedAt = sql`coalesce(${t.approvedAt}, ${t.createdAt})`;
const isNewUpload = sql<boolean>`${publishedAt} > coalesce(${w.lastViewedAt}, ${w.createdAt})`;
// An uploader who hid their profile, or its uploads, is no longer followed from here
export const isHidden = sql<boolean>`(coalesce(${p.privateProfile}, false) or coalesce(${p.profilePrivacy}->>'uploads', 'members') <> 'members')`;

export interface Viewer { id: string; isAdmin?: boolean; isModerator?: boolean }

/** Same rule as the catalogue: approved, or pending and one's own (or staff) */
export function visibleTo(viewer: Viewer) {
  return viewer.isAdmin || viewer.isModerator
    ? eq(t.isActive, true)
    : and(eq(t.isActive, true), or(eq(t.isApproved, true), eq(t.uploaderId, viewer.id)));
}

/** Every saved torrent the member can still open. Removed ones are left out. */
export function savedTorrents(viewer: Viewer) {
  const author = alias(u, 'author');
  return db.select({
    infoHash: t.infoHash, name: t.name, size: t.size, categoryId: t.categoryId, createdAt: t.createdAt,
    uploader: author.username, savedAt: w.createdAt, isNew: sql<boolean>`${w.lastViewedAt} is null`,
  }).from(w).innerJoin(t, eq(t.id, w.torrentId)).leftJoin(author, eq(author.id, t.uploaderId))
    .where(and(eq(w.userId, viewer.id), visibleTo(viewer)));
}

/** Followed uploaders, most recently followed first, with their new uploads */
export async function followedUploaders(userId: string) {
  const [rows, fresh] = await Promise.all([
    db.select({ id: w.id, userId: u.id, username: u.username, avatarUrl: u.avatarUrl, hidden: isHidden })
      .from(w).innerJoin(u, eq(u.id, w.uploaderId)).leftJoin(p, eq(p.userId, u.id))
      .where(eq(w.userId, userId)).orderBy(desc(w.createdAt), w.id),
    db.select({ id: w.id, count: sql<number>`count(*)::int` })
      .from(w).innerJoin(t, eq(t.uploaderId, w.uploaderId))
      .where(and(eq(w.userId, userId), published, isNewUpload)).groupBy(w.id),
  ]);
  const counts = new Map(fresh.map((row) => [row.id, row.count]));
  return rows.map((row) => ({ ...row, newUploads: row.hidden ? 0 : counts.get(row.id) ?? 0 }));
}

/** The last uploads of each of these follows */
export function latestUploads(watchIds: string[], each = 3) {
  const latest = db.select({
    infoHash: t.infoHash, name: t.name, size: t.size, createdAt: t.createdAt,
    isNew: isNewUpload.as('is_new'), publishedAt: sql`${publishedAt}`.as('published_at'),
  }).from(t).where(and(eq(t.uploaderId, w.uploaderId), published)).orderBy(desc(publishedAt), t.id).limit(each).as('latest');
  return db.select({
    watchId: w.id, infoHash: latest.infoHash, name: latest.name, size: latest.size,
    createdAt: latest.createdAt, isNew: latest.isNew,
  }).from(w).innerJoinLateral(latest, sql`true`)
    .where(inArray(w.id, watchIds)).orderBy(desc(latest.publishedAt), latest.infoHash);
}

/** Ids for the private feed: approved uploads of the followed uploaders */
export function followedReleases(userId: string, limit: number) {
  return db.select({ id: t.id }).from(w)
    .innerJoin(t, eq(t.uploaderId, w.uploaderId)).leftJoin(p, eq(p.userId, w.uploaderId))
    .where(and(eq(w.userId, userId), isNotNull(w.uploaderId), published, sql`not ${isHidden}`))
    .orderBy(desc(publishedAt), t.id).limit(limit);
}
