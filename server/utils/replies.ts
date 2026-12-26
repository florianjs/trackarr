import { and, eq, inArray, sql } from 'drizzle-orm';
import { db, schema } from '../db';
import { EXCERPT_SOURCE_LENGTH } from '../../shared/utils/forum';
import { quoteOf, type Quote } from '../../shared/utils/replies';

const { forumPosts, torrentComments, shoutMessages, users } = schema;

/** The ids answered by these rows, once each */
const answered = (rows: { replyTo: string | null }[]) =>
  [...new Set(rows.flatMap((row) => row.replyTo ?? []))];

const byId = (rows: Parameters<typeof quoteOf>[0][]) => new Map<string, Quote>(rows.map((row) => [row.id, quoteOf(row)]));

function requireOriginal<T>(row: T | undefined) {
  if (!row) throw createError({ statusCode: 404, message: 'The message you are replying to no longer exists' });
}

// ---- Before saving a reply: its original must be in the same conversation

export async function checkPostReply(topicId: string, replyTo?: string | null) {
  if (!replyTo) return;
  requireOriginal(await db.query.forumPosts.findFirst({
    where: and(eq(forumPosts.id, replyTo), eq(forumPosts.topicId, topicId)), columns: { id: true },
  }));
}

export async function checkCommentReply(torrentId: string, replyTo?: string | null) {
  if (!replyTo) return;
  requireOriginal(await db.query.torrentComments.findFirst({
    where: and(eq(torrentComments.id, replyTo), eq(torrentComments.torrentId, torrentId)), columns: { id: true },
  }));
}

export async function checkShoutReply(channelId: string, replyTo?: string | null) {
  if (!replyTo) return;
  const row = await db.query.shoutMessages.findFirst({
    where: and(eq(shoutMessages.id, replyTo), eq(shoutMessages.channelId, channelId)), columns: { deletedAt: true, torrentId: true },
  });
  requireOriginal(row?.deletedAt || row?.torrentId ? undefined : row);
}

// ---- What a page of replies shows of their originals, read at display time:
// an edited or deleted original never survives in a quote

/** Quotes of forum posts, with the page of the topic holding each original */
export async function postQuotes(rows: { replyTo: string | null }[], limit: number) {
  const ids = answered(rows);
  if (!ids.length) return new Map<string, Quote>();
  return byId(await db.select({
    id: forumPosts.id, userId: users.id, username: users.username,
    text: sql<string>`left(${forumPosts.content}, ${EXCERPT_SOURCE_LENGTH})`,
    page: sql<number>`(select count(*)::int from ${forumPosts} other where other.topic_id = ${forumPosts.topicId}
      and (other.created_at, other.id) < (${forumPosts.createdAt}, ${forumPosts.id})) / ${limit}::int + 1`,
  }).from(forumPosts).innerJoin(users, eq(users.id, forumPosts.authorId)).where(inArray(forumPosts.id, ids)));
}

/** Quotes of torrent comments (newest first), with their page when the list has pages */
export async function commentQuotes(rows: { replyTo: string | null }[], limit?: number) {
  const ids = answered(rows);
  if (!ids.length) return new Map<string, Quote>();
  return byId(await db.select({
    id: torrentComments.id, userId: users.id, username: users.username,
    text: sql<string>`left(${torrentComments.content}, ${EXCERPT_SOURCE_LENGTH})`,
    ...(limit && {
      page: sql<number>`(select count(*)::int from ${torrentComments} other where other.torrent_id = ${torrentComments.torrentId}
        and (other.created_at, other.id) > (${torrentComments.createdAt}, ${torrentComments.id})) / ${limit}::int + 1`,
    }),
  }).from(torrentComments).innerJoin(users, eq(users.id, torrentComments.authorId)).where(inArray(torrentComments.id, ids)));
}

/** Quotes of chat messages; a deleted original never sends its text */
export async function shoutQuotes(rows: { replyTo: string | null }[]) {
  const ids = answered(rows);
  if (!ids.length) return new Map<string, Quote>();
  return byId(await db.select({
    id: shoutMessages.id, userId: users.id, username: users.username,
    // Announcements take no reply. One accepted by an older version shows no
    // torrent name, since the torrent may have been withdrawn.
    text: sql<string | null>`case when ${shoutMessages.deletedAt} is null and ${shoutMessages.torrentId} is null then ${shoutMessages.body} end`,
  }).from(shoutMessages).innerJoin(users, eq(users.id, shoutMessages.userId)).where(inArray(shoutMessages.id, ids)));
}
