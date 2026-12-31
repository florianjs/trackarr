import { MAX_DONATION } from '../../shared/utils/torrentSupport';
import { count, eq, inArray, sql } from 'drizzle-orm';
import type { AnyPgColumn } from 'drizzle-orm/pg-core';
import { db } from '../db';
import { torrents, torrentThanks, users } from '../db/schema';
import { changeBonusPoints, requireBonusEnabled, rethrowBonusError, type Tx } from './bonus';

// Read the count and the current member's state in one pass on the detail page.
export function thanksSummary(torrentId: AnyPgColumn) {
  return sql<{ count: number; mine: boolean }>`(
    SELECT json_build_object('count', count(*), 'mine', coalesce(bool_or(th.user_id = ${sql.placeholder('userId')}), false))
    FROM torrent_thanks th WHERE th.torrent_id = ${torrentId}
  )`.as('thanks');
}

// Keep the recipient stable until commit. A transfer since the page was opened
// must never redirect a member's gift to someone else.
async function supportTarget(tx: Tx, infoHash: string, userId: string, uploaderId: string) {
  const [torrent] = await tx.select({
    id: torrents.id, name: torrents.name, uploaderId: torrents.uploaderId,
    isApproved: torrents.isApproved, isActive: torrents.isActive,
  }).from(torrents).where(eq(torrents.infoHash, infoHash)).for('share');
  if (!torrent?.isActive || !torrent.isApproved) {
    throw createError({ statusCode: 404, message: 'Torrent not found' });
  }
  if (!torrent.uploaderId || torrent.uploaderId !== uploaderId) {
    throw createError({ statusCode: 409, message: 'The uploader has changed' });
  }
  if (torrent.uploaderId === userId) {
    throw createError({ statusCode: 400, message: 'You cannot support your own upload' });
  }
  return torrent;
}

export async function thankUploader(infoHash: string, userId: string, uploaderId: string) {
  return db.transaction(async (tx) => {
    const torrent = await supportTarget(tx, infoHash, userId, uploaderId);
    await tx.insert(torrentThanks).values({ torrentId: torrent.id, userId }).onConflictDoNothing();
    const [total] = await tx.select({ count: count() }).from(torrentThanks)
      .where(eq(torrentThanks.torrentId, torrent.id));
    return { count: total!.count, mine: true };
  });
}

export async function donateToUploader(infoHash: string, userId: string, uploaderId: string, points: number) {
  await requireBonusEnabled();
  if (!Number.isSafeInteger(points) || points < 1 || points > MAX_DONATION) {
    throw createError({ statusCode: 400, message: 'Invalid donation amount' });
  }
  try {
    await db.transaction(async (tx) => {
      const torrent = await supportTarget(tx, infoHash, userId, uploaderId);
      // Lock in a consistent order even when two members donate to each other.
      const accounts = await tx.select({
        id: users.id, banned: users.isBanned, pending: users.paymentPending,
      }).from(users).where(inArray(users.id, [userId, uploaderId]))
        .orderBy(users.id).for('no key update');
      if (accounts.length !== 2 || accounts.some(account => account.banned || account.pending)) {
        throw createError({ statusCode: 403, message: 'Account unavailable' });
      }

      const entry = { refId: torrent.id, description: torrent.name };
      await changeBonusPoints(tx, { ...entry, userId, amount: -points, type: 'donation_sent' });
      await changeBonusPoints(tx, { ...entry, userId: uploaderId, amount: points, type: 'donation_received' });
    });
  } catch (error) {
    rethrowBonusError(error);
  }
  return { success: true };
}
