import { and, eq, inArray, or, sql } from 'drizzle-orm';
import { db, schema } from '../db';
import type { ContentActor } from '../../shared/utils/contentRights';
import type { Tx } from './bonus';

const { torrents: t, roles } = schema;

/** Staff always may. Other members need the permission on their role, off by default. */
export async function canMergeTorrents(actor: ContentActor) {
  if (actor.isAdmin || actor.isModerator) return true;
  // The session already read the role id: no query for members without a role
  if (!actor.roleId) return false;
  const [role] = await db.select({ allowed: roles.canMergeTorrents }).from(roles).where(eq(roles.id, actor.roleId));
  return role?.allowed ?? false;
}

// Two overlapping merges must not leave a release in a group without its main one
const lock = (tx: Tx) => tx.execute(sql`select pg_advisory_xact_lock(7202615)`);

/** Show these releases as one, under the main one. Groups already formed join whole. */
export function mergeTorrents(infoHashes: string[], main: string) {
  return db.transaction(async tx => {
    await lock(tx);
    const rows = await tx.select({ id: t.id, infoHash: t.infoHash, group: t.mergeGroup }).from(t)
      .where(and(inArray(t.infoHash, infoHashes), eq(t.isApproved, true), eq(t.isActive, true)));
    const lead = rows.find(row => row.infoHash === main);
    if (!lead || rows.length !== infoHashes.length) {
      throw createError({ statusCode: 400, message: 'Only published torrents can be merged' });
    }
    const groups = rows.flatMap(row => row.group ?? []);
    const merged = await tx.update(t).set({ mergeGroup: lead.id })
      .where(or(inArray(t.infoHash, infoHashes), groups.length ? inArray(t.mergeGroup, groups) : undefined))
      .returning({ id: t.id });
    return merged.length;
  });
}

/** Undo: every release of the selected groups gets its own row back. */
export function unmergeTorrents(infoHashes: string[]) {
  return db.transaction(async tx => {
    await lock(tx);
    const rows = await tx.select({ group: t.mergeGroup }).from(t).where(inArray(t.infoHash, infoHashes));
    const groups = rows.flatMap(row => row.group ?? []);
    if (!groups.length) return 0;
    const split = await tx.update(t).set({ mergeGroup: null }).where(inArray(t.mergeGroup, groups)).returning({ id: t.id });
    return split.length;
  });
}
