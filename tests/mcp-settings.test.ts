import { describe, expect, it } from 'vitest';
import {
  DEFAULT_MCP_SETTINGS,
  MCP_SCOPES,
  mcpSettingsSchema,
  mcpScopesForRole,
  parseMcpSettings,
} from '../shared/utils/mcp';

describe('MCP settings', () => {
  it('starts disabled with a bounded independent request budget', () => {
    expect(parseMcpSettings(null)).toEqual(DEFAULT_MCP_SETTINGS);
  });

  it('refuses malformed persisted settings rather than exposing MCP', () => {
    expect(parseMcpSettings('{bad json')).toEqual(DEFAULT_MCP_SETTINGS);
    expect(parseMcpSettings(JSON.stringify({
      audience: 'members', scopes: ['catalog.read', 'catalog.read'], requestLimit: 60, windowSeconds: 60,
    }))).toEqual(DEFAULT_MCP_SETTINGS);
  });

  it('requires a complete, finite settings document from administrators', () => {
    expect(mcpSettingsSchema.safeParse({
      audience: 'members', scopes: ['catalog.read'], requestLimit: 300, windowSeconds: 60,
    }).success).toBe(true);
    expect(mcpSettingsSchema.safeParse({
      audience: 'members', scopes: ['catalog.read'], requestLimit: 300.5, windowSeconds: 60,
    }).success).toBe(false);
    expect(mcpSettingsSchema.safeParse({
      audience: 'members', scopes: ['catalog.read'], requestLimit: 300, windowSeconds: 60, ignored: true,
    }).success).toBe(false);
  });

  it('only offers scopes a member currently has the role to use', () => {
    const grant = ['catalog.read', 'uploads.create', 'moderation.releases', 'admin.forum'] as const;
    expect(mcpScopesForRole(grant, 'member')).toEqual(['catalog.read', 'uploads.create']);
    expect(mcpScopesForRole(grant, 'moderator')).toEqual(['catalog.read', 'uploads.create', 'moderation.releases']);
    expect(mcpScopesForRole(grant, 'admin')).toEqual(grant);
  });

  it('preserves existing read-only settings when more scopes become available', () => {
    const stored = { ...DEFAULT_MCP_SETTINGS, audience: 'members' };
    expect(parseMcpSettings(JSON.stringify(stored))).toEqual(stored);
    expect(new Set(MCP_SCOPES).size).toBe(MCP_SCOPES.length);
  });
});
