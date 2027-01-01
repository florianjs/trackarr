import { eq, inArray, sql } from 'drizzle-orm';
import { db, schema } from '../db';
import { importedIds } from '../federation/catalog';
import type { Tx } from './bonus';
import type { GrantTarget } from './grantTarget';
import { lockRoleRules, refreshMemberRoles } from './memberRoles';
import { PANIC_LOCK_ID } from './panic';

const { torrents, users, panicState } = schema;

export interface TorrentTransfer {
  infoHash: string;
  name: string;
  from: { id: string; username: string } | null;
  to: { id: string; username: string };
}

/**
 * Give one or more torrents to another member. Only the ownership moves: an upload bonus
 * already paid, past activity and filled bounties stay with whoever earned them.
 * A pending torrent pays its new owner when it is approved.
 *
 * `record` writes the admin log entries with the change: without it, nothing moves.
 */
export async function transferTorrents(
  selection: string | string[],
  target: GrantTarget,
  record: (tx: Tx, transfers: TorrentTransfer[]) => Promise<void>,
) {
  const bulk = Array.isArray(selection);
  const infoHashes = bulk ? selection : [selection];
  return db.transaction(async (tx) => {
    // Same order as an approval: panic, role rules, torrent, then members
    await tx.execute(sql`select pg_advisory_xact_lock_shared(${PANIC_LOCK_ID})`);
    const [panic] = await tx.select({ isEncrypted: panicState.isEncrypted }).from(panicState).limit(1);
    if (panic?.isEncrypted) {
      throw createError({ statusCode: 503, message: 'Torrents cannot be edited while the site is locked' });
    }
    await lockRoleRules(tx);

    const rows = await tx
      .select({ id: torrents.id, infoHash: torrents.infoHash, name: torrents.name, uploaderId: torrents.uploaderId })
      .from(torrents).where(inArray(torrents.infoHash, infoHashes)).orderBy(torrents.id).for('update');
    if (rows.length !== infoHashes.length) throw createError({ statusCode: 404, message: 'Torrent not found' });
    // Federation recognises its listings by their missing uploader
    const imported = await importedIds(tx, rows);
    if (!bulk && imported.size) {
      throw createError({ statusCode: 409, message: 'A torrent imported from a partner site has no owner to change' });
    }

    const [found] = await tx.select({ id: users.id }).from(users)
      .where(target.by === 'id' ? eq(users.id, target.id) : sql`lower(${users.username}) = lower(${target.username})`)
      .limit(1);
    if (!found) throw createError({ statusCode: 404, message: 'No member found with this name or ID' });
    const changes = rows.filter(row => !imported.has(row.id) && row.uploaderId !== found.id);
    if (!bulk && !changes.length) {
      throw createError({ statusCode: 409, message: 'This member already owns the torrent' });
    }

    // Lock members in ID order, so that opposite transfers cannot deadlock. A ban
    // or an account deletion either finished before this lock, or waits for it.
    const memberIds = [...new Set([found.id, ...changes.flatMap(row => row.uploaderId ? [row.uploaderId] : [])])];
    const members = await tx
      .select({ id: users.id, username: users.username, isBanned: users.isBanned })
      .from(users).where(inArray(users.id, memberIds))
      .orderBy(users.id).for('no key update');
    const to = members.find((member) => member.id === found.id);
    // Deleted accounts are kept as banned ones
    if (!to || to.isBanned) {
      throw createError({ statusCode: 400, message: 'A banned or deleted account cannot receive a torrent' });
    }
    const uploader = { id: to.id, username: to.username };
    const owners = new Map(members.map(({ id, username }) => [id, { id, username }]));
    const transfers = changes.map(({ infoHash, name, uploaderId }) => ({
      infoHash, name, from: uploaderId ? owners.get(uploaderId) ?? null : null, to: uploader,
    }));

    if (changes.length) {
      await tx.update(torrents).set({ uploaderId: to.id }).where(inArray(torrents.id, changes.map(row => row.id)));
      await refreshMemberRoles(tx, memberIds);
      await record(tx, transfers);
    }
    return { uploader, transfers, skipped: rows.length - changes.length };
  });
}
