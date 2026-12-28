import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { defaultNoRolePermissions } from '../shared/utils/noRolePermissions';
import { hasRolePermission, requireRolePermission } from '../server/utils/memberRoles';

const mocks = vi.hoisted(() => ({ where: vi.fn(), getNoRolePermissions: vi.fn() }));
vi.mock('../server/db', async () => ({
  schema: await import('../server/db/schema'),
  db: { select: () => ({ from: () => ({ leftJoin: () => ({ where: mocks.where }) }) }) },
}));
vi.mock('../server/utils/settings', () => ({ getNoRolePermissions: mocks.getNoRolePermissions }));

describe('effective permissions for members', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubGlobal('createError', (options: object) => Object.assign(new Error(), options));
    mocks.getNoRolePermissions.mockResolvedValue({ ...defaultNoRolePermissions, canUpload: false });
  });
  afterEach(() => vi.unstubAllGlobals());

  it('applies the configured default only to the selected action of a member without a role', async () => {
    mocks.where.mockResolvedValue([{ roleId: null, allowed: null, skip: null }]);
    await expect(requireRolePermission({ id: 'plain-member' }, 'canUpload')).rejects.toMatchObject({
      statusCode: 403,
      data: { code: 'ROLE_DENIED', permission: 'canUpload' },
    });
    await expect(requireRolePermission({ id: 'plain-member' }, 'canReply')).resolves.toBeUndefined();
  });

  it('uses the assigned role and passes through its upload moderation setting', async () => {
    mocks.where.mockResolvedValue([{ roleId: 'publisher', allowed: true, skip: true }]);
    await expect(requireRolePermission({ id: 'publisher' }, 'canUpload')).resolves.toMatchObject({ skip: true });
    expect(mocks.getNoRolePermissions).not.toHaveBeenCalled();
  });

  it('answers without throwing for a role, a member without one, a missing account and staff', async () => {
    mocks.where.mockResolvedValueOnce([{ roleId: 'vip', allowed: true, skip: false }]);
    expect(await hasRolePermission({ id: 'vip' }, 'canWatch')).toBe(true);
    mocks.where.mockResolvedValueOnce([{ roleId: 'basic', allowed: false, skip: false }]);
    expect(await hasRolePermission({ id: 'basic' }, 'canWatch')).toBe(false);
    mocks.getNoRolePermissions.mockResolvedValue({ ...defaultNoRolePermissions, canWatch: false });
    mocks.where.mockResolvedValueOnce([{ roleId: null, allowed: null, skip: null }]);
    expect(await hasRolePermission({ id: 'plain-member' }, 'canWatch')).toBe(false);
    mocks.where.mockResolvedValueOnce([]);
    expect(await hasRolePermission({ id: 'deleted' }, 'canWatch')).toBe(false);
    expect(await hasRolePermission({ id: 'admin', isAdmin: true }, 'canWatch')).toBe(true);
  });

  it('preserves the staff exception', async () => {
    await expect(requireRolePermission({ id: 'moderator', isModerator: true }, 'canUpload')).resolves.toBeUndefined();
    expect(mocks.where).not.toHaveBeenCalled();
  });
});
