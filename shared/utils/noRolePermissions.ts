export const noRolePermissionKeys = [
  'canUpload',
  'canCreateTopics',
  'canReply',
  'canComment',
  'canCreateBounties',
  'canInvite',
  'canWatch',
] as const;

export type NoRolePermission = typeof noRolePermissionKeys[number];
export type NoRolePermissions = Record<NoRolePermission, boolean>;

export const defaultNoRolePermissions: NoRolePermissions = {
  canUpload: true,
  canInvite: true,
  canCreateTopics: true,
  canReply: true,
  canComment: true,
  canCreateBounties: true,
  canWatch: true,
};

/** Invalid legacy values keep the permissive behaviour that existed before this setting. */
export function parseNoRolePermissions(value: string | null): NoRolePermissions {
  if (!value) return { ...defaultNoRolePermissions };
  try {
    const parsed = JSON.parse(value) as Partial<NoRolePermissions>;
    return Object.fromEntries(noRolePermissionKeys.map(key => [key, parsed[key] !== false])) as NoRolePermissions;
  } catch {
    return { ...defaultNoRolePermissions };
  }
}
