import { eq, inArray, sql } from 'drizzle-orm';
import { db, schema } from '../db';
import { importedIds } from '../federation/catalog';
import type { Tx } from './bonus';
import type { GrantTarget } from './grantTarget';
import { lockRoleRules, refreshMemberRoles } from './memberRoles';
import { PANIC_LOCK_ID } from './panic';

const { torrents, users, panicState } = schema;

export interface TorrentTransfer {
  name: string;
  from: { id: string; username: string } | null;
  to: { id: string; username: string };
}

/**
 * Give a torrent to another member. Only the ownership moves: an upload bonus
 * already paid, past activity and filled bounties stay with whoever earned them.
 * A pending torrent pays its new owner when it is approved.
 *
 * `record` writes the admin log entry with the change: without it, nothing moves.
 */
export async function transferTorrent(
  infoHash: string,
  target: GrantTarget,
  record: (tx: Tx, transfer: TorrentTransfer) => Promise<void>,
): Promise<TorrentTransfer> {
  return db.transaction(async (tx) => {
    // Same order as an approval: panic, role rules, torrent, then members
    await tx.execute(sql`select pg_advisory_xact_lock_shared(${PANIC_LOCK_ID})`);
    const [panic] = await tx.select({ isEncrypted: panicState.isEncrypted }).from(panicState).limit(1);
    if (panic?.isEncrypted) {
      throw createError({ statusCode: 503, message: 'Torrents cannot be edited while the site is locked' });
    }
    await lockRoleRules(tx);

    const [torrent] = await tx
      .select({ id: torrents.id, name: torrents.name, uploaderId: torrents.uploaderId })
      .from(torrents).where(eq(torrents.infoHash, infoHash)).for('update');
    if (!torrent) throw createError({ statusCode: 404, message: 'Torrent not found' });
    // Federation recognises its listings by their missing uploader
    if ((await importedIds(tx, [torrent])).size) {
      throw createError({ statusCode: 409, message: 'A torrent imported from a partner site has no owner to change' });
    }

    const [found] = await tx.select({ id: users.id }).from(users)
      .where(target.by === 'id' ? eq(users.id, target.id) : sql`lower(${users.username}) = lower(${target.username})`)
      .limit(1);
    if (!found) throw createError({ statusCode: 404, message: 'No member found with this name or ID' });
    if (found.id === torrent.uploaderId) {
      throw createError({ statusCode: 409, message: 'This member already owns the torrent' });
    }

    // Both rows in ID order, so that opposite transfers cannot deadlock. A ban
    // or an account deletion either finished before this lock, or waits for it.
    const members = await tx
      .select({ id: users.id, username: users.username, isBanned: users.isBanned })
      .from(users).where(inArray(users.id, [found.id, ...(torrent.uploaderId ? [torrent.uploaderId] : [])]))
      .orderBy(users.id).for('no key update');
    const to = members.find((member) => member.id === found.id);
    // Deleted accounts are kept as banned ones
    if (!to || to.isBanned) {
      throw createError({ statusCode: 400, message: 'A banned or deleted account cannot receive a torrent' });
    }
    const from = members.find((member) => member.id === torrent.uploaderId);

    await tx.update(torrents).set({ uploaderId: to.id }).where(eq(torrents.id, torrent.id));
    // Automatic roles count approved uploads
    await refreshMemberRoles(tx, [torrent.uploaderId, to.id]);

    const transfer = {
      name: torrent.name,
      from: from ? { id: from.id, username: from.username } : null,
      to: { id: to.id, username: to.username },
    };
    await record(tx, transfer);
    return transfer;
  });
}
