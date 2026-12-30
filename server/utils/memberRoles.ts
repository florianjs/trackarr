import { eq, sql } from 'drizzle-orm';
import { db, schema } from '../db';
import { getNoRolePermissions, getSettingsFresh, SETTINGS_KEYS, type SettingsExecutor } from './settings';
import type { Tx } from './bonus';
import type { NoRolePermission } from '../../shared/utils/noRolePermissions';

type Member = { id: string; isAdmin?: boolean; isModerator?: boolean };

async function readRight(member: Member, permission: NoRolePermission) {
  if (member.isAdmin || member.isModerator) return { allowed: true };
  const [role] = await db.select({ roleId: schema.users.roleId, allowed: schema.roles[permission], skip: schema.roles.canUploadWithoutModeration })
    .from(schema.users).leftJoin(schema.roles, eq(schema.roles.id, schema.users.roleId))
    .where(eq(schema.users.id, member.id));
  const allowed = !!role && !!(role.roleId ? role.allowed : (await getNoRolePermissions())[permission]);
  return { allowed, role: role?.roleId ? role : undefined };
}

export async function hasRolePermission(member: Member, permission: NoRolePermission) {
  return (await readRight(member, permission)).allowed;
}

// Member permissions never confer staff access. Call after the session or CLI
// guard, which also applies the staff two-factor policy.
export async function requireRolePermission(member: Member, permission: NoRolePermission) {
  const { allowed, role } = await readRight(member, permission);
  if (!allowed) {
    throw createError({ statusCode: 403, message: 'Your role does not allow this action', data: { code: 'ROLE_DENIED', permission } });
  }
  return role;
}

// Serialize rule changes against torrent events. Uploaders can progress in
// parallel. Take this lock before crediting bonuses (which locks user rows).
export async function lockRoleRules(tx: Tx, write = false) {
  await tx.execute(write ? sql`select pg_advisory_xact_lock(7202614)` : sql`select pg_advisory_xact_lock_shared(7202614)`);
}

/** Role for new accounts, or null. Hold lockRoleRules when writing the result. */
export async function getDefaultRoleId(executor: SettingsExecutor): Promise<string | null> {
  const id = (await getSettingsFresh([SETTINGS_KEYS.DEFAULT_ROLE], executor)).get(SETTINGS_KEYS.DEFAULT_ROLE);
  if (!id) return null;
  const [role] = await executor.select({ id: schema.roles.id }).from(schema.roles).where(eq(schema.roles.id, id));
  return role?.id ?? null;
}

// Single-member updates use the uploader index. Only rule changes need the
// whole catalogue. Lock affected users before counting concurrent approvals.
export async function refreshMemberRoles(tx: Tx, ids?: (string | null)[]) {
  const members = [...new Set(ids?.filter((id): id is string => !!id))].sort();
  if (ids && !members.length) return;
  const target = ids ? sql`and u.id in (${sql.join(members.map(id => sql`${id}`), sql`, `)})` : sql``;
  const uploads = ids ? sql`and uploader_id in (${sql.join(members.map(id => sql`${id}`), sql`, `)})` : sql``;
  if (ids) {
    await tx.execute(sql`select u.id from users u where not u.role_manual ${target} order by u.id for no key update`);
  }
  await tx.execute(sql`
    with totals as (
      select uploader_id, count(*) as n, sum(size) as bytes
      from torrents where is_approved and uploader_id is not null ${uploads}
      group by uploader_id
    ), chosen as (
      select u.id, coalesce((
        select r.id from roles r
        where r.min_uploads > 0 and totals.n >= r.min_uploads
          and totals.bytes >= r.min_gib::bigint * 1073741824
        order by r.priority desc, r.min_uploads desc, r.min_gib desc, r.id
        limit 1
      ), u.default_role_id) as winner
      from users u left join totals on totals.uploader_id = u.id
      where not u.role_manual and (totals.n is not null or u.role_id is not null or u.default_role_id is not null) ${target}
    )
    update users u set role_id = chosen.winner from chosen
    where u.id = chosen.id and not u.role_manual and u.role_id is distinct from chosen.winner
  `);
}
