import { randomUUID } from 'node:crypto';
import { and, desc, eq, gt, gte, lte, sql } from 'drizzle-orm';
import type { AnyPgColumn } from 'drizzle-orm/pg-core';
import { db } from '../db';
import { freeleechTokenTransactions, freeleechTokenUses, torrents, users } from '../db/schema';
import { canAccessTorrent } from '../../shared/utils/contentRights';
import { parseTokenHours } from '../../shared/utils/freeleechTokens';
import type { Tx } from './bonus';
import { SETTINGS_KEYS, getFreeleechStateFresh, getSetting } from './settings';

export type TokenMovement = 'admin' | 'quest_reward' | 'streak_milestone' | 'purchase' | 'use';

export async function getTokenHours(): Promise<number> {
  return parseTokenHours(await getSetting(SETTINGS_KEYS.FREELEECH_TOKEN_HOURS));
}

/**
 * Move a member's token balance and record it, inside `tx`. The only place the
 * balance changes: a debit never goes below zero, even with concurrent requests.
 */
export async function changeFreeleechTokens(
  tx: Tx,
  entry: { userId: string; amount: number; type: TokenMovement; description?: string; refId?: string }
): Promise<number> {
  if (!Number.isSafeInteger(entry.amount) || entry.amount === 0) {
    throw createError({ statusCode: 400, message: 'Invalid number of tokens' });
  }
  const [account] = await tx.update(users)
    .set({ freeleechTokens: sql`${users.freeleechTokens} + ${entry.amount}` })
    .where(and(
      eq(users.id, entry.userId),
      entry.amount < 0 ? gte(users.freeleechTokens, -entry.amount) : undefined
    ))
    .returning({ balance: users.freeleechTokens });
  if (!account) throw createError({ statusCode: 400, message: 'Not enough freeleech tokens' });
  await tx.insert(freeleechTokenTransactions).values({ id: randomUUID(), ...entry });
  return account.balance;
}

/** Spend one token on a torrent. The caller tells the tracker once committed. */
export async function spendFreeleechToken(
  user: { id: string; isAdmin: boolean; isModerator: boolean },
  infoHash: string,
  now = Date.now()
): Promise<{ balance: number; expiresAt: number }> {
  // The token would run out for nothing meanwhile
  if ((await getFreeleechStateFresh()).active) {
    throw createError({ statusCode: 409, message: 'Freeleech is already on for everyone' });
  }
  const expiresAt = now + await getTokenHours() * 3_600_000;
  return db.transaction(async (tx) => {
    const [torrent] = await tx.select({
      id: torrents.id,
      name: torrents.name,
      isApproved: torrents.isApproved,
      isActive: torrents.isActive,
      uploaderId: torrents.uploaderId,
    }).from(torrents).where(eq(torrents.infoHash, infoHash)).for('share');
    if (!torrent || !torrent.isActive || !canAccessTorrent(user, torrent)) {
      throw createError({ statusCode: 404, message: 'Torrent not found' });
    }
    // Replaces an expired use, never a running one: two clicks cost one token
    const [use] = await tx.insert(freeleechTokenUses)
      .values({ userId: user.id, torrentId: torrent.id, expiresAt })
      .onConflictDoUpdate({
        target: [freeleechTokenUses.userId, freeleechTokenUses.torrentId],
        set: { expiresAt, createdAt: new Date(now) },
        setWhere: lte(freeleechTokenUses.expiresAt, now),
      })
      .returning({ expiresAt: freeleechTokenUses.expiresAt });
    if (!use) throw createError({ statusCode: 409, message: 'A token is already running on this torrent' });
    const balance = await changeFreeleechTokens(tx, {
      userId: user.id, amount: -1, type: 'use', description: torrent.name, refId: torrent.id,
    });
    return { balance, expiresAt };
  });
}

/**
 * Read with a torrent, in the same query: the balance of the member given as
 * the `userId` placeholder and the end of their token there, running or not.
 * In `extras`, Drizzle binds every column object to the torrent, hence the plain
 * names, and drops `mapWith`, hence the cast (a bigint would come as text).
 */
export const tokenExtras = (torrent: { id: AnyPgColumn }) => ({
  tokenBalance: sql<number | null>`(SELECT u.freeleech_tokens FROM users u WHERE u.id = ${sql.placeholder('userId')})`
    .as('token_balance'),
  tokenUntil: sql<number | null>`(SELECT f.expires_at::float8 FROM freeleech_token_uses f
    WHERE f.user_id = ${sql.placeholder('userId')} AND f.torrent_id = ${torrent.id})`
    .as('token_until'),
});

export async function memberTokens(userId: string) {
  const [hours, account, active, history] = await Promise.all([
    getTokenHours(),
    db.select({ balance: users.freeleechTokens }).from(users).where(eq(users.id, userId)),
    db.select({ infoHash: torrents.infoHash, name: torrents.name, expiresAt: freeleechTokenUses.expiresAt })
      .from(freeleechTokenUses)
      .innerJoin(torrents, eq(torrents.id, freeleechTokenUses.torrentId))
      .where(and(eq(freeleechTokenUses.userId, userId), gt(freeleechTokenUses.expiresAt, Date.now())))
      .orderBy(freeleechTokenUses.expiresAt),
    db.select({
      id: freeleechTokenTransactions.id,
      amount: freeleechTokenTransactions.amount,
      type: freeleechTokenTransactions.type,
      description: freeleechTokenTransactions.description,
      createdAt: freeleechTokenTransactions.createdAt,
    }).from(freeleechTokenTransactions)
      .where(eq(freeleechTokenTransactions.userId, userId))
      .orderBy(desc(freeleechTokenTransactions.createdAt), desc(freeleechTokenTransactions.id))
      .limit(20),
  ]);
  return { hours, balance: account[0]?.balance ?? 0, active, history };
}
