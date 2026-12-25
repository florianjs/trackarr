import { randomUUID } from 'crypto';
import { and, count, desc, eq, gt, inArray, isNull, notExists, or, sql } from 'drizzle-orm';
import { db, schema } from '../db';
import { canAccessTorrent } from '../../shared/utils/contentRights';
import { COMMENTS_PER_PAGE } from '../../shared/utils/listPages';
import { MAX_MENTIONS, MENTION_ALL, mentionedNames } from '../../shared/utils/mentions';
import { isShoutboxEnabled } from './settings';
import { canReadChannel, isStaff, type ShoutViewer } from './shoutboxRules';

/** The list shows the latest ones; the badge stops counting there */
export const MENTIONS_SHOWN = 30;
const EXCERPT_LENGTH = 160;

type Source = { shoutId: string } | { commentId: string };

/**
 * Store who a message mentions. The message is already sent: a failure here is
 * logged, and never reported as a failure to send it.
 */
export async function recordMentions(
  author: Pick<ShoutViewer, 'id' | 'isAdmin' | 'isModerator'>,
  text: string,
  source: Source
): Promise<void> {
  try {
    await storeMentions(author, text, source);
  } catch (err) {
    console.error('[Mentions] Not recorded:', err);
  }
}

async function storeMentions(author: Pick<ShoutViewer, 'id' | 'isAdmin' | 'isModerator'>, text: string, source: Source) {
  const { memberMentions: m, users, userBlocks } = schema;
  const names = mentionedNames(text);
  if (!names.length) return;

  if ('shoutId' in source && names.includes(MENTION_ALL) && isStaff(author)) {
    await db.insert(m).values({ id: randomUUID(), userId: null, authorId: author.id, ...source });
    return; // Everyone is already told
  }

  // An edited comment only tells the names it adds, within the same limit
  let left = MAX_MENTIONS;
  if ('commentId' in source) {
    const [row] = await db.select({ n: count() }).from(m).where(eq(m.commentId, source.commentId));
    left -= row?.n ?? 0;
  }
  if (left <= 0) return;

  const members = await db.select({ id: users.id, name: sql<string>`lower(${users.username})` }).from(users).where(and(
    inArray(sql`lower(${users.username})`, names.slice(0, MAX_MENTIONS)),
    notExists(db.select({ one: sql`1` }).from(userBlocks)
      .where(and(eq(userBlocks.blockerId, users.id), eq(userBlocks.blockedId, author.id))))
  ));
  const rows = members.filter((member) => member.id !== author.id).slice(0, left)
    .map((member) => ({ id: randomUUID(), userId: member.id, authorId: author.id, ...source }));
  if (rows.length) await db.insert(m).values(rows).onConflictDoNothing();
}

export interface MentionItem {
  id: string;
  kind: 'shout' | 'comment';
  author: { id: string; username: string };
  everyone: boolean;
  excerpt: string;
  /** Channel or torrent name */
  place: string;
  to: string;
  createdAt: Date;
  unread: boolean;
}

/** The latest mentions of a member, without those they can no longer read */
export async function listMentions(viewer: ShoutViewer, unreadOnly = false): Promise<MentionItem[]> {
  const { memberMentions: m, memberPreferences, shoutMessages, shoutChannels, torrentComments, torrents, users } = schema;
  const [me] = await db
    .select({ joined: users.createdAt, readAt: memberPreferences.mentionsReadAt })
    .from(users)
    .leftJoin(memberPreferences, eq(memberPreferences.userId, users.id))
    .where(eq(users.id, viewer.id));
  if (!me) return [];
  const since = me.readAt ?? me.joined;

  const [rows, shoutbox] = await Promise.all([
    db
      .select({
        id: m.id, userId: m.userId, createdAt: m.createdAt,
        authorId: users.id, authorName: users.username,
        shoutBody: shoutMessages.body, shoutDeleted: shoutMessages.deletedAt, channel: shoutChannels,
        commentId: torrentComments.id, comment: torrentComments.content,
        // Newest first, as on the torrent page
        page: sql<number>`(select count(*)::int from ${torrentComments} other where other.torrent_id = ${torrentComments.torrentId}
          and (other.created_at, other.id) > (${torrentComments.createdAt}, ${torrentComments.id})) / ${COMMENTS_PER_PAGE}::int + 1`,
        torrent: {
          name: torrents.name, infoHash: torrents.infoHash, isActive: torrents.isActive,
          isApproved: torrents.isApproved, uploaderId: torrents.uploaderId,
        },
      })
      .from(m)
      .innerJoin(users, eq(users.id, m.authorId))
      .leftJoin(shoutMessages, eq(shoutMessages.id, m.shoutId))
      .leftJoin(shoutChannels, eq(shoutChannels.id, shoutMessages.channelId))
      .leftJoin(torrentComments, eq(torrentComments.id, m.commentId))
      .leftJoin(torrents, eq(torrents.id, torrentComments.torrentId))
      .where(and(
        // @all does not reach back to before the member joined
        or(eq(m.userId, viewer.id), and(isNull(m.userId), gt(m.createdAt, me.joined))),
        unreadOnly ? gt(m.createdAt, since) : undefined
      ))
      .orderBy(desc(m.createdAt))
      .limit(MENTIONS_SHOWN),
    isShoutboxEnabled(),
  ]);

  const items: MentionItem[] = [];
  for (const row of rows) {
    const everyone = row.userId === null;
    if (everyone && row.authorId === viewer.id) continue;
    const common = {
      id: row.id, author: { id: row.authorId, username: row.authorName }, everyone,
      createdAt: row.createdAt, unread: row.createdAt > since,
    };
    if (row.channel && row.shoutBody !== null) {
      if (!shoutbox || row.shoutDeleted || !canReadChannel(row.channel, viewer)) continue;
      items.push({
        ...common, kind: 'shout', excerpt: row.shoutBody.slice(0, EXCERPT_LENGTH), place: row.channel.name,
        to: `/shoutbox?channel=${encodeURIComponent(row.channel.slug)}`,
      });
    } else if (row.torrent && row.comment !== null) {
      if (!canAccessTorrent(viewer, row.torrent)) continue;
      items.push({
        ...common, kind: 'comment', excerpt: row.comment.slice(0, EXCERPT_LENGTH), place: row.torrent.name,
        to: `/torrents/${row.torrent.infoHash}?commentsPage=${row.page}#comment-${row.commentId}`,
      });
    }
  }
  return items;
}

export async function markMentionsRead(userId: string): Promise<void> {
  const { memberPreferences } = schema;
  await db.insert(memberPreferences).values({ userId, mentionsReadAt: sql`now()` })
    .onConflictDoUpdate({ target: memberPreferences.userId, set: { mentionsReadAt: sql`now()` } });
}
