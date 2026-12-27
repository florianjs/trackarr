import { beforeEach, describe, expect, it, vi } from 'vitest';

const state = vi.hoisted(() => ({
  settings: {
    apiEnabled: false, legacyImportEnabled: true,
    requestLimit: 60, writeLimit: 20, windowSeconds: 60,
  },
  quota: vi.fn(),
}));

vi.mock('../server/utils/mcpSettings', () => ({ readMcpSettings: async () => state.settings }));
vi.mock('../server/utils/mcpQuota', () => ({ consumeMcpQuota: state.quota }));

const event = (method: string, path: string) => ({ method, path }) as never;

describe('legacy tk import authorization', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    state.settings = { apiEnabled: false, legacyImportEnabled: true, requestLimit: 60, writeLimit: 20, windowSeconds: 60 };
    vi.stubGlobal('createError', (fields: object) => Object.assign(new Error('refused'), fields));
  });

  it('preserves historical native limits while REST API is disabled', async () => {
    const { authorizeLegacyImport } = await import('../server/utils/restLegacyImport');
    await expect(authorizeLegacyImport(event('POST', '/api/torrents/matches'), 'member')).resolves.toBe('match');
    expect(state.quota).not.toHaveBeenCalled();
  });

  it('uses the shared API account and write budgets for legacy uploads', async () => {
    state.settings.apiEnabled = true;
    const { authorizeLegacyImport } = await import('../server/utils/restLegacyImport');
    await expect(authorizeLegacyImport(event('POST', '/api/torrents'), 'member')).resolves.toBe('upload');
    expect(state.quota).toHaveBeenNthCalledWith(1, expect.anything(), 'member', state.settings);
    expect(state.quota).toHaveBeenNthCalledWith(2, expect.anything(), 'member', {
      requestLimit: 20, windowSeconds: 60,
    }, expect.any(Number), 'write');
  });

  it('does not charge a write budget for a read-like cross-seed match', async () => {
    state.settings.apiEnabled = true;
    const { authorizeLegacyImport } = await import('../server/utils/restLegacyImport');
    await authorizeLegacyImport(event('POST', '/api/torrents/matches'), 'member');
    expect(state.quota).toHaveBeenCalledTimes(1);
  });

  it('refuses a tk key when import compatibility is switched off', async () => {
    state.settings.legacyImportEnabled = false;
    const { authorizeLegacyImport } = await import('../server/utils/restLegacyImport');
    await expect(authorizeLegacyImport(event('GET', '/api/upload-assistant/config'), 'member'))
      .rejects.toMatchObject({ statusCode: 403 });
  });
});
