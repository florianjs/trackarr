import { afterEach, describe, expect, it, vi } from 'vitest';
import { validRateLimit } from '../app/utils/apiRateLimit';
import { mcpSettingsSchema, parseMcpSettings } from '../shared/utils/mcp';

describe('validRateLimit', () => {
  it.each([
    [10, 1, 1], [3600, 1000, 500], [60, 60, 20],
    [9, 60, 20], [3601, 60, 20], [60, 0, 20], [60, 1001, 20], [60.5, 60, 20], [60, 1.5, 20],
    [60, 60, 0], [60, 60, 501], [60, 60, 1.5],
  ])('agrees with the server for %s seconds, %s requests and %s writes', (windowSeconds, requestLimit, writeLimit) => {
    const settings = { ...parseMcpSettings(null), windowSeconds, requestLimit, writeLimit };
    const draft = { windowSeconds, limits: { requests: requestLimit, writes: writeLimit } };
    expect(validRateLimit(draft)).toBe(mcpSettingsSchema.safeParse(settings).success);
  });

  it('refuses a cleared field', () => {
    expect(validRateLimit({ windowSeconds: '' as unknown as number, limits: { requests: 60, writes: 20 } })).toBe(false);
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
    expect(mcpClientNames()).toEqual([
      { id: 'tool', name: 'Tool' },
      { id: 'trackarr:upload-cli', name: 'Trackarr upload CLI' },
    ]);
  });

  it('allows a third-party client to use the former bundled CLI identifier', async () => {
    vi.stubEnv('MCP_ORIGIN', 'https://tracker.example');
    vi.stubEnv('MCP_OAUTH_COOKIE_KEY', 'k'.repeat(64));
    vi.stubEnv('MCP_OAUTH_CLIENTS', JSON.stringify([
      { id: 'trackarr-upload', name: 'Third-party uploader', redirectUris: ['https://tool.example/callback'] },
    ]));
    vi.resetModules();
    const { mcpClientNames } = await import('../server/mcp/config');
    expect(mcpClientNames()).toEqual([
      { id: 'trackarr-upload', name: 'Third-party uploader' },
      { id: 'trackarr:upload-cli', name: 'Trackarr upload CLI' },
    ]);
  });
});
