import { randomUUID } from 'crypto';
import { and, desc, eq, inArray, isNotNull, isNull, ne, notExists, or, sql } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import { db, schema } from '../db';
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

  const members = await db.select({ id: users.id, name: sql<string>`lower(${users.username})` }).from(users).where(and(
    inArray(sql`lower(${users.username})`, names.slice(0, MAX_MENTIONS)),
    notExists(db.select({ one: sql`1` }).from(userBlocks)
      .where(and(eq(userBlocks.blockerId, users.id), eq(userBlocks.blockedId, author.id))))
  ));
  const others = members.map((member) => member.id).filter((id) => id !== author.id);
  if (!others.length) return;
  const rows = (ids: string[]) => ids.map((userId) => ({ id: randomUUID(), userId, authorId: author.id, ...source }));
  if ('shoutId' in source) {
    await db.insert(m).values(rows(others)).onConflictDoNothing();
    return;
  }
  // An edited comment only tells the names it adds, within the same limit. The
  // lock makes two edits at once count one after the other.
  await db.transaction(async (tx) => {
    const { torrentComments: c } = schema;
    const [comment] = await tx.select({ id: c.id }).from(c).where(eq(c.id, source.commentId)).for('update');
    if (!comment) return;
    const told = await tx.select({ userId: m.userId }).from(m).where(eq(m.commentId, source.commentId));
    const added = others.filter((id) => !told.some((row) => row.userId === id)).slice(0, Math.max(0, MAX_MENTIONS - told.length));
    if (added.length) await tx.insert(m).values(rows(added)).onConflictDoNothing();
  });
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
export async function listMentions(viewer: ShoutViewer, unreadOnly = false, enabled = isShoutboxEnabled()): Promise<MentionItem[]> {
  const { memberMentions: m, memberPreferences, shoutMessages, shoutChannels, torrentComments, torrents, userBlocks, users } = schema;
  const staff = isStaff(viewer);
  const [channels, shoutbox] = await Promise.all([db.select().from(shoutChannels), enabled]);
  const readable = shoutbox ? channels.filter((channel) => canReadChannel(channel, viewer)) : [];
  // Compared in the database: a Date would lose the digits after the millisecond
  const joined = sql`(select ${users.createdAt} from ${users} where ${users.id} = ${viewer.id})`;
  const unread = sql<boolean>`${m.createdAt} > coalesce((select ${memberPreferences.mentionsReadAt}
    from ${memberPreferences} where ${memberPreferences.userId} = ${viewer.id}), ${joined})`;

  const author = alias(users, 'author');
  const rows = await db
    .select({
      id: m.id, userId: m.userId, createdAt: m.createdAt, unread,
      authorId: author.id, authorName: author.username,
      shoutId: shoutMessages.id, shoutBody: shoutMessages.body, channelId: shoutMessages.channelId,
      commentId: torrentComments.id, comment: torrentComments.content, torrentName: torrents.name,
    })
    .from(m)
    .innerJoin(author, eq(author.id, m.authorId))
    .leftJoin(shoutMessages, eq(shoutMessages.id, m.shoutId))
    .leftJoin(torrentComments, eq(torrentComments.id, m.commentId))
    .leftJoin(torrents, eq(torrents.id, torrentComments.torrentId))
    .where(and(
      or(
        eq(m.userId, viewer.id),
        // @all: not from oneself, from before joining, or from someone blocked
        and(
          isNull(m.userId), ne(m.authorId, viewer.id), sql`${m.createdAt} > ${joined}`,
          notExists(db.select({ one: sql`1` }).from(userBlocks)
            .where(and(eq(userBlocks.blockerId, viewer.id), eq(userBlocks.blockedId, m.authorId))))
        )
      ),
      // What the member can no longer read must not take the place of the rest
      or(
        and(
          readable.length ? inArray(shoutMessages.channelId, readable.map((channel) => channel.id)) : sql`false`,
          isNull(shoutMessages.deletedAt), isNotNull(shoutMessages.body)
        ),
        // Same rule as canAccessTorrent()
        and(eq(torrents.isActive, true), staff ? undefined : or(eq(torrents.isApproved, true), eq(torrents.uploaderId, viewer.id)))
      ),
      unreadOnly ? unread : undefined
    ))
    .orderBy(desc(m.createdAt), desc(m.id))
    .limit(MENTIONS_SHOWN);

  return rows.flatMap((row): MentionItem[] => {
    const common = {
      id: row.id, author: { id: row.authorId, username: row.authorName }, everyone: row.userId === null,
      createdAt: row.createdAt, unread: row.unread,
    };
    const channel = readable.find((item) => item.id === row.channelId);
    if (channel && row.shoutBody !== null) {
      return [{
        ...common, kind: 'shout', excerpt: row.shoutBody.slice(0, EXCERPT_LENGTH), place: channel.name,
        to: `/shoutbox?channel=${encodeURIComponent(channel.slug)}#shout-${row.shoutId}`,
      }];
    }
    if (row.comment === null || row.torrentName === null) return [];
    return [{
      ...common, kind: 'comment', excerpt: row.comment.slice(0, EXCERPT_LENGTH), place: row.torrentName,
      to: `/comment/${row.commentId}`,
    }];
  });
}

/** Everything up to one mention of the member's list is read. Never moves back. */
export async function markMentionsRead(userId: string, last: string): Promise<void> {
  const { memberMentions: m, memberPreferences: p } = schema;
  const [seen] = await db.select({ at: sql<string>`${m.createdAt}::text` }).from(m)
    .where(and(eq(m.id, last), or(eq(m.userId, userId), isNull(m.userId))));
  if (!seen) return;
  const at = sql`${seen.at}::timestamp`;
  await db.insert(p).values({ userId, mentionsReadAt: at })
    .onConflictDoUpdate({ target: p.userId, set: { mentionsReadAt: sql`greatest(${p.mentionsReadAt}, ${at})` } });
}
