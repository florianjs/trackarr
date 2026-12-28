import { afterEach, describe, expect, it, vi } from 'vitest';

const state = vi.hoisted(() => ({
  generation: 'before-panic',
  lock: false,
  changeGenerationWhenAuthenticating: false,
  reserve: vi.fn(),
  execute: vi.fn(),
  finish: vi.fn(),
  send: vi.fn(),
}));

vi.mock('h3', async importOriginal => ({
  ...await importOriginal<typeof import('h3')>(),
  sendWebResponse: state.send,
}));

vi.mock('../server/mcp/access', () => ({
  limitMcpEntry: vi.fn(),
  captureMcpPanicGeneration: vi.fn(() => state.generation),
  assertMcpUnlocked: vi.fn(() => {
    if (state.lock) throw Object.assign(new Error('locked'), { statusCode: 423 });
  }),
  rejectMcpToken: vi.fn(() => {
    throw Object.assign(new Error('revoked'), { statusCode: 401 });
  }),
  requireRestAvailable: vi.fn(() => ({
    config: { origin: 'https://tracker.test' },
    settings: {},
  })),
  requireMcpConnection: vi.fn(() => {
    if (state.changeGenerationWhenAuthenticating) state.generation = 'after-panic';
    return { connection: { id: 'connection' }, scopes: [] };
  }),
}));

vi.mock('../server/rest/session', () => ({
  createApiSession: () => ({
    operations: new Map([
      ['search_catalog', { resourceOnly: false }],
      ['get_release', { resourceOnly: false }],
      ['download_import_torrent', { resourceOnly: true }],
    ]),
    reserve: state.reserve,
    execute: state.execute,
    fail: vi.fn(),
    finish: state.finish,
  }),
}));

vi.mock('../shared/utils/integrationDocs', () => ({
  REST_DOCUMENTATION: { reference: 'https://docs.test/rest' },
}));

function event(path = 'releases') {
  return { method: 'GET', context: {}, path } as never;
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.resetModules();
  state.generation = 'before-panic';
  state.lock = false;
  state.changeGenerationWhenAuthenticating = false;
  state.reserve.mockReset();
  state.execute.mockReset();
  state.finish.mockReset();
  state.send.mockReset();
});

async function handler(path = 'releases') {
  vi.stubGlobal('defineEventHandler', (value: unknown) => value);
  vi.stubGlobal('getQuery', () => ({}));
  vi.stubGlobal('getRouterParam', () => path);
  vi.stubGlobal('setHeader', vi.fn());
  vi.stubGlobal('createError', (fields: object) => Object.assign(new Error(), fields));
  return (await import('../server/api/v1/[...path]')).default;
}

describe('REST response fence', () => {
  it('does not return a result when Panic Mode changes its generation during execution', async () => {
    state.execute.mockResolvedValue({ id: 'catalogue-result' });
    state.finish.mockImplementation(async () => { state.generation = 'after-panic'; });
    const endpoint = await handler();

    await expect(endpoint(event())).rejects.toMatchObject({ statusCode: 401 });
    expect(state.reserve).toHaveBeenCalledOnce();
    expect(state.execute).toHaveBeenCalledOnce();
    expect(state.finish).toHaveBeenCalledOnce();
  });

  it('does not return a result while Panic Mode is still locked', async () => {
    state.execute.mockResolvedValue({ id: 'catalogue-result' });
    state.finish.mockImplementation(async () => { state.lock = true; });
    const endpoint = await handler();

    await expect(endpoint(event())).rejects.toMatchObject({ statusCode: 423 });
    expect(state.finish).toHaveBeenCalledOnce();
  });

  it.each([
    ['unlocked', 404],
    ['locked', 423],
    ['restored', 401],
  ])('checks Panic Mode before reporting a missing release when %s', async (mode, statusCode) => {
    state.execute.mockResolvedValue(null);
    state.finish.mockImplementation(async () => {
      if (mode === 'locked') state.lock = true;
      if (mode === 'restored') state.generation = 'after-panic';
    });
    const path = 'releases/' + 'a'.repeat(40);
    const endpoint = await handler(path);

    await expect(endpoint(event(path))).rejects.toMatchObject({ statusCode });
    expect(state.reserve).toHaveBeenCalledWith('get_release');
    expect(state.finish).toHaveBeenCalledOnce();
  });

  it('fences the authenticated discovery response too', async () => {
    state.changeGenerationWhenAuthenticating = true;
    const endpoint = await handler('');

    await expect(endpoint(event(''))).rejects.toMatchObject({ statusCode: 401 });
    expect(state.reserve).not.toHaveBeenCalled();
    expect(state.execute).not.toHaveBeenCalled();
    expect(state.finish).not.toHaveBeenCalled();
  });

  it('checks Panic Mode after recording the operation and before sending a torrent', async () => {
    state.execute.mockResolvedValue(new Response(Uint8Array.of(1, 2, 3)));
    state.finish.mockImplementation(async () => { state.generation = 'after-panic'; });
    const path = 'import/torrents/' + 'a'.repeat(40);
    const endpoint = await handler(path);

    await expect(endpoint(event(path))).rejects.toMatchObject({ statusCode: 401 });
    expect(state.finish).toHaveBeenCalledOnce();
    expect(state.send).not.toHaveBeenCalled();
  });
});
