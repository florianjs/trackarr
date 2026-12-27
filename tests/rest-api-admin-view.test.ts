import { afterEach, describe, expect, it, vi } from 'vitest';
import { validRateLimit } from '../app/utils/apiRateLimit';
import { mcpSettingsSchema, parseMcpSettings } from '../shared/utils/mcp';

describe('validRateLimit', () => {
  it.each([
    [10, 1], [3600, 1000], [60, 60],
    [9, 60], [3601, 60], [60, 0], [60, 1001], [60.5, 60], [60, 1.5],
  ])('agrees with the server for %s seconds and %s requests', (windowSeconds, requestLimit) => {
    const settings = { ...parseMcpSettings(null), windowSeconds, requestLimit };
    expect(validRateLimit(settings)).toBe(mcpSettingsSchema.safeParse(settings).success);
  });

  it('refuses a cleared field', () => {
    expect(validRateLimit({ windowSeconds: '' as unknown as number, requestLimit: 60 })).toBe(false);
  });
});

describe('mcpClientNames', () => {
  afterEach(() => { vi.unstubAllEnvs(); vi.resetModules(); });

  it('lists nothing when the API is not configured', async () => {
    vi.stubEnv('MCP_ORIGIN', '');
    vi.resetModules();
    const { mcpClientNames } = await import('../server/mcp/config');
    expect(mcpClientNames()).toEqual([]);
  });

  it('never exposes secrets or redirect URIs', async () => {
    vi.stubEnv('MCP_ORIGIN', 'https://tracker.example');
    vi.stubEnv('MCP_OAUTH_COOKIE_KEY', 'k'.repeat(64));
    vi.stubEnv('MCP_OAUTH_CLIENTS', JSON.stringify([
      { id: 'tool', name: 'Tool', redirectUris: ['https://tool.example/callback'], secret: 's'.repeat(32) },
    ]));
    vi.resetModules();
    const { mcpClientNames } = await import('../server/mcp/config');
    expect(mcpClientNames()).toEqual([{ id: 'tool', name: 'Tool' }]);
  });
});
