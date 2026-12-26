import { describe, expect, it } from 'vitest';
import { defaultNoRolePermissions, parseNoRolePermissions } from '../shared/utils/noRolePermissions';

describe('permissions for members without a role', () => {
  it('preserves the historic permissive behaviour when the setting is absent or malformed', () => {
    expect(parseNoRolePermissions(null)).toEqual(defaultNoRolePermissions);
    expect(parseNoRolePermissions('{not json')).toEqual(defaultNoRolePermissions);
  });

  it('accepts each configured member permission while leaving unspecified legacy values enabled', () => {
    expect(parseNoRolePermissions(JSON.stringify({ canUpload: false, canInvite: false }))).toEqual({
      ...defaultNoRolePermissions,
      canUpload: false,
      canInvite: false,
    });
  });
});
