import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const { authorize, list } = vi.hoisted(() => ({ authorize: vi.fn(), list: vi.fn() }));
vi.mock('../server/utils/adminAuth', () => ({ requireAdminSession: authorize }));
// Deliberately omit the member API. A preview must not even read a ballot.
vi.mock('../server/utils/sitePlugins', () => ({ listSitePlugins: list }));

describe('read-only editor endpoint', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    vi.stubGlobal('defineEventHandler', handler => handler);
    vi.stubGlobal('setHeader', vi.fn());
    vi.stubGlobal('getQuery', (event: { query: unknown }) => event.query);
    vi.stubGlobal('createError', (input: object) => Object.assign(new Error(), input));
  });
  afterEach(() => vi.unstubAllGlobals());

  async function preview(query: Record<string, string>) {
    const { default: handle } = await import('../server/api/admin/plugins/preview.get');
    return handle({ query } as never);
  }

  it('requires an administrator before loading data, even for the visitor view', async () => {
    authorize.mockRejectedValue({ statusCode: 403 });
    await expect(preview({ audience: 'visitor' })).rejects.toMatchObject({ statusCode: 403 });
    expect(list).not.toHaveBeenCalled();
  });

  it('refuses a role override before reading settings', async () => {
    await expect(preview({ audience: 'member', role: 'admin' })).rejects.toMatchObject({ statusCode: 400 });
    expect(list).not.toHaveBeenCalled();
  });

  it('serves a private read-only snapshot', async () => {
    list.mockResolvedValue([]);
    await expect(preview({ audience: 'member' })).resolves.toEqual({ readOnly: true, audience: 'member', blocks: {} });
    expect(setHeader).toHaveBeenCalledWith(expect.anything(), 'Cache-Control', 'private, no-store');
  });
});
