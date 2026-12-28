import { afterEach, describe, expect, it, vi } from 'vitest';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { hasCliProfile, loginCli, logoutCli, openCliSession, __oauth } from '../tools/upload-cli/oauth';

const origin = 'https://tracker.example';
let directory: string | undefined;
let deviceStarts = 0;
let deviceWaiters: Array<() => void> = [];

function response(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
}

function metadata() {
  return [
    response({ resource: origin + '/api/v1', authorization_servers: [origin + '/mcp/oauth'] }),
    response({
      issuer: origin + '/mcp/oauth', token_endpoint: origin + '/mcp/oauth/token',
      revocation_endpoint: origin + '/mcp/oauth/token/revocation',
      device_authorization_endpoint: origin + '/mcp/oauth/device/auth',
      grant_types_supported: ['authorization_code', 'refresh_token', 'urn:ietf:params:oauth:grant-type:device_code'],
    }),
  ];
}

function token(access: string, refresh: string) {
  return { access_token: access.repeat(32), token_type: 'Bearer', expires_in: 600, refresh_token: refresh.repeat(32) };
}

async function prepare() {
  directory = await mkdtemp(join(tmpdir(), 'trackarr-cli-oauth-'));
  process.env.TRACKARR_CONFIG_DIR = directory;
}

async function state(profile: string) {
  const key = __oauth.connectionKey(origin, profile);
  return JSON.parse(await readFile(__oauth.connectionPath(key), 'utf8'));
}

async function completeDeviceLogin(login: Promise<void>) {
  if (deviceStarts) deviceStarts--;
  else await new Promise<void>(resolve => deviceWaiters.push(resolve));
  await vi.advanceTimersByTimeAsync(1_000);
  await login;
}

afterEach(async () => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  vi.useRealTimers();
  delete process.env.TRACKARR_CONFIG_DIR;
  if (directory) await rm(directory, { recursive: true, force: true });
  directory = undefined;
  deviceStarts = 0;
  deviceWaiters = [];
});

function installDeviceServer(options: { token?: ReturnType<typeof token>; revoke?: (value: string) => Response; refresh?: () => Response | Promise<Response> } = {}) {
  let deviceCalls = 0;
  vi.stubGlobal('fetch', vi.fn(async (input: string | URL, init: RequestInit = {}) => {
    const url = String(input);
    if (url.endsWith('/.well-known/oauth-protected-resource/api/v1')) return metadata()[0]!;
    if (url.endsWith('/.well-known/oauth-authorization-server/mcp/oauth')) return metadata()[1]!;
    if (url.endsWith('/device/auth')) {
      const waiter = deviceWaiters.shift();
      if (waiter) waiter(); else deviceStarts++;
      return response({ device_code: 'd'.repeat(32), user_code: 'ABCD-EFGH', verification_uri: origin + '/mcp/oauth/device', expires_in: 300, interval: 1 });
    }
    if (url.endsWith('/token/revocation')) return options.revoke?.(new URLSearchParams(String(init.body)).get('token')!) ?? response({});
    if (url.endsWith('/token')) {
      const grant = new URLSearchParams(String(init.body)).get('grant_type');
      if (grant === 'refresh_token') return options.refresh?.() ?? response(token('b', 's'));
      deviceCalls++;
      return response(options.token ?? token(deviceCalls === 1 ? 'a' : 'b', deviceCalls === 1 ? 'r' : 's'));
    }
    if (url.endsWith('/api/v1/actions')) return response({ version: 1, actions: [] });
    throw new Error(`unexpected ${url}`);
  }));
}

describe('upload CLI OAuth device flow', () => {
  it('recognizes canonical spellings of the same tracker origin', () => {
    expect(__oauth.normalOrigin('https://TRACKER.example:443')).toBe(origin);
    expect(() => __oauth.normalOrigin('https://tracker.example/path')).toThrow('tracker URL');
  });

  it('stores one atomic state file after device authorization', async () => {
    await prepare();
    vi.useFakeTimers();
    installDeviceServer();
    const login = loginCli(origin, 'seedbox', ['uploads.create']);
    await completeDeviceLogin(login);
    vi.useRealTimers();
    const key = __oauth.connectionKey(origin, 'seedbox');
    const saved = await state('seedbox');
    expect(saved.connection.scopes).toEqual(['uploads.create']);
    expect(saved.connection.accessToken).toBe('a'.repeat(32));
    await expect(readFile(__oauth.lockPath(key), 'utf8')).rejects.toMatchObject({ code: 'ENOENT' });
    expect(await hasCliProfile(origin, 'seedbox')).toBe(true);
  });

  it('uses the active profile and rejects an old job after replacement', async () => {
    await prepare();
    vi.useFakeTimers();
    installDeviceServer();
    let login = loginCli(origin, 'seedbox', ['uploads.create']);
    await completeDeviceLogin(login);
    const session = await openCliSession(origin, 'seedbox');
    login = loginCli(origin, 'seedbox', ['import.match']);
    await completeDeviceLogin(login);
    vi.useRealTimers();
    await expect(session!.request('/api/v1/actions')).rejects.toThrow('connection changed during this CLI run');
    expect((await state('seedbox')).connection.scopes).toEqual(['import.match']);
  });

  it('keeps an unsuccessful revocation in the single profile state', async () => {
    await prepare();
    vi.useFakeTimers();
    const revocations: string[] = [];
    installDeviceServer({ revoke: value => {
      revocations.push(value);
      return response({ error: 'temporarily_unavailable' }, 503);
    } });
    let login = loginCli(origin, 'seedbox', ['uploads.create']);
    await completeDeviceLogin(login);
    login = loginCli(origin, 'seedbox', ['import.match']);
    await completeDeviceLogin(login);
    vi.useRealTimers();
    expect(revocations).toEqual(['r'.repeat(32)]);
    expect((await state('seedbox')).pendingRevocations).toHaveLength(1);
  });

  it('lets concurrent readers wait for a refresh instead of asking for a new login', async () => {
    await prepare();
    vi.useFakeTimers();
    let finishRefresh!: (reply: Response) => void;
    let refreshStarted!: () => void;
    const tokenReply = new Promise<Response>(resolve => { finishRefresh = resolve; });
    const refreshRequest = new Promise<void>(resolve => { refreshStarted = resolve; });
    const refresh = vi.fn(() => {
      refreshStarted();
      return tokenReply;
    });
    installDeviceServer({ refresh });
    const login = loginCli(origin, 'seedbox', ['uploads.create']);
    await completeDeviceLogin(login);
    vi.useRealTimers();

    const key = __oauth.connectionKey(origin, 'seedbox');
    const saved = await state('seedbox');
    saved.connection.accessExpiresAt = Date.now() - 1;
    await writeFile(__oauth.connectionPath(key), JSON.stringify(saved));
    const first = await openCliSession(origin, 'seedbox');
    const existing = await openCliSession(origin, 'seedbox');
    const request = first!.request('/api/v1/actions');
    await refreshRequest;
    const opened = openCliSession(origin, 'seedbox');
    const waiting = existing!.request('/api/v1/actions');
    const complete = Promise.all([request, opened, waiting]);
    // Attach assertions before releasing the token response so an early
    // authentication failure cannot go unobserved by the test runner.
    const expected = expect(complete).resolves.toEqual([
      expect.any(Response), expect.objectContaining({ request: expect.any(Function) }), expect.any(Response),
    ]);
    await new Promise(resolve => setTimeout(resolve, 120));
    finishRefresh(response(token('b', 's')));
    await expected;
    expect(refresh).toHaveBeenCalledTimes(1);
    expect((await state('seedbox')).connection.refreshToken).toBe('s'.repeat(32));
  });

  it('marks a refresh as needing a new login before an uncertain request', async () => {
    await prepare();
    vi.useFakeTimers();
    installDeviceServer({ refresh: () => response({ error: 'server_error' }, 500) });
    const login = loginCli(origin, 'seedbox', ['uploads.create']);
    await completeDeviceLogin(login);
    vi.useRealTimers();
    const key = __oauth.connectionKey(origin, 'seedbox');
    const saved = await state('seedbox');
    saved.connection.accessExpiresAt = Date.now() - 1;
    await writeFile(__oauth.connectionPath(key), JSON.stringify(saved));
    const session = await openCliSession(origin, 'seedbox');
    await expect(session!.request('/api/v1/actions')).rejects.toThrow('HTTP 500');
    expect((await state('seedbox')).connection.reauthRequired).toBe(true);
    await expect(openCliSession(origin, 'seedbox')).resolves.toBeNull();
  });

  it('clears the refresh marker after a known rate limit', async () => {
    await prepare();
    vi.useFakeTimers();
    installDeviceServer({ refresh: () => response({ error: 'slow_down' }, 429) });
    const login = loginCli(origin, 'seedbox', ['uploads.create']);
    await completeDeviceLogin(login);
    vi.useRealTimers();
    const key = __oauth.connectionKey(origin, 'seedbox');
    const saved = await state('seedbox');
    saved.connection.accessExpiresAt = Date.now() - 1;
    await writeFile(__oauth.connectionPath(key), JSON.stringify(saved));
    const session = await openCliSession(origin, 'seedbox');
    await expect(session!.request('/api/v1/actions')).rejects.toThrow('HTTP 429');
    expect((await state('seedbox')).connection.reauthRequired).toBeUndefined();
  });

  it('disables the local profile before a tracker outage prevents revocation', async () => {
    await prepare();
    vi.useFakeTimers();
    installDeviceServer();
    const login = loginCli(origin, 'seedbox', ['uploads.create']);
    await completeDeviceLogin(login);
    vi.useRealTimers();
    vi.stubGlobal('fetch', vi.fn(async () => { throw new Error('offline'); }));
    await logoutCli(origin, 'seedbox');
    const saved = await state('seedbox');
    expect(saved.disabled).toBe(true);
    expect(saved.pendingRevocations).toHaveLength(1);
    expect(await hasCliProfile(origin, 'seedbox')).toBe(true);
    await expect(openCliSession(origin, 'seedbox')).resolves.toBeNull();
    const revoked: string[] = [];
    installDeviceServer({ revoke: value => {
      revoked.push(value);
      return response({});
    } });
    await logoutCli(origin, 'seedbox');
    expect(revoked).toEqual([saved.pendingRevocations[0].refreshToken]);
    expect(await state('seedbox')).toEqual({ disabled: true });
  });

});
