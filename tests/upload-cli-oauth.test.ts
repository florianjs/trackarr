import { afterEach, describe, expect, it, vi } from 'vitest';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { loginCli, logoutCli, openCliSession } from '../tools/upload-cli/oauth';

const origin = 'https://tracker.example';
let directory: string | undefined;

function response(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
}

function metadata() {
  return [
    response({ resource: origin + '/api/v1', authorization_servers: [origin + '/mcp/oauth'] }),
    response({
      issuer: origin + '/mcp/oauth',
      token_endpoint: origin + '/mcp/oauth/token',
      revocation_endpoint: origin + '/mcp/oauth/token/revocation',
      device_authorization_endpoint: origin + '/mcp/oauth/device/auth',
      grant_types_supported: ['authorization_code', 'refresh_token', 'urn:ietf:params:oauth:grant-type:device_code'],
    }),
  ];
}

async function prepare() {
  directory = await mkdtemp(join(tmpdir(), 'trackarr-cli-oauth-'));
  process.env.TRACKARR_CONFIG_DIR = directory;
}

afterEach(async () => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  vi.useRealTimers();
  delete process.env.TRACKARR_CONFIG_DIR;
  if (directory) await rm(directory, { recursive: true, force: true });
  directory = undefined;
});

describe('upload CLI OAuth device flow', () => {
  it('stores a device-flow grant then rotates it before a REST call', async () => {
    await prepare();
    vi.useFakeTimers();
    const calls: [string, RequestInit][] = [];
    let tokenCalls = 0;
    vi.stubGlobal('fetch', vi.fn(async (input: string | URL | Request, init: RequestInit = {}) => {
      const url = String(input);
      calls.push([url, init]);
      if (url.endsWith('/api/v1/.well-known/oauth-protected-resource/api/v1')) throw new Error('wrong URL');
      if (url.endsWith('/.well-known/oauth-protected-resource/api/v1')) return metadata()[0]!;
      if (url.endsWith('/.well-known/oauth-authorization-server/mcp/oauth')) return metadata()[1]!;
      if (url.endsWith('/device/auth')) return response({
        device_code: 'd'.repeat(32), user_code: 'ABCD-EFGH', verification_uri: origin + '/mcp/oauth/device',
        expires_in: 300, interval: 1,
      });
      if (url.endsWith('/token')) {
        tokenCalls++;
        if (tokenCalls === 1) return response({ error: 'authorization_pending' }, 400);
        if (tokenCalls === 2) return response({ access_token: 'a'.repeat(32), token_type: 'Bearer', expires_in: 1, refresh_token: 'r'.repeat(32) });
        return response({ access_token: 'b'.repeat(32), token_type: 'Bearer', expires_in: 600, refresh_token: 's'.repeat(32) });
      }
      if (url.endsWith('/api/v1/actions')) return response({ version: 1, actions: [] });
      throw new Error(`unexpected ${url}`);
    }));
    const output = vi.spyOn(process.stderr, 'write').mockImplementation(() => true);
    const login = loginCli(origin, 'seedbox', ['uploads.create']);
    await vi.advanceTimersByTimeAsync(2_000);
    await login;
    vi.useRealTimers();
    expect(output).toHaveBeenCalledWith(expect.stringContaining('ABCD-EFGH'));
    const [first, second] = await Promise.all([
      openCliSession(origin, 'seedbox'),
      openCliSession(origin, 'seedbox'),
    ]);
    expect(first).not.toBeNull();
    expect(second).not.toBeNull();
    const [result, concurrent] = await Promise.all([
      first!.request('/api/v1/actions'),
      second!.request('/api/v1/actions'),
    ]);
    expect(tokenCalls).toBe(3);
    expect(result.status).toBe(200);
    expect(concurrent.status).toBe(200);
    const request = calls.find(([url]) => url.endsWith('/api/v1/actions'))?.[1];
    expect(new Headers(request?.headers).get('authorization')).toBe(`Bearer ${'b'.repeat(32)}`);
    const { __oauth } = await import('../tools/upload-cli/oauth');
    const connection = JSON.parse(await readFile(join(directory!, `oauth-${__oauth.connectionKey(origin, 'seedbox')}.json`), 'utf8'));
    expect(JSON.stringify(connection)).toContain('s'.repeat(32));
    expect(JSON.stringify(connection)).not.toContain('r'.repeat(32));
  });

  it('does not save a denied device authorization', async () => {
    await prepare();
    vi.useFakeTimers();
    vi.stubGlobal('fetch', vi.fn(async (input: string | URL) => {
      const url = String(input);
      if (url.endsWith('/.well-known/oauth-protected-resource/api/v1')) return metadata()[0]!;
      if (url.endsWith('/.well-known/oauth-authorization-server/mcp/oauth')) return metadata()[1]!;
      if (url.endsWith('/device/auth')) return response({
        device_code: 'd'.repeat(32), user_code: 'ABCD-EFGH', verification_uri: origin + '/mcp/oauth/device',
        expires_in: 300, interval: 1,
      });
      return response({ error: 'access_denied' }, 400);
    }));
    vi.spyOn(process.stderr, 'write').mockImplementation(() => true);
    const pending = loginCli(origin, 'remote', ['uploads.create']);
    const rejected = expect(pending).rejects.toThrow('authorization was declined');
    await vi.advanceTimersByTimeAsync(1_000);
    await rejected;
    await expect(openCliSession(origin, 'remote')).resolves.toBeNull();
  });

  it('removes local credentials even when revocation cannot be reached', async () => {
    await prepare();
    const directoryPath = directory!;
    const { __oauth } = await import('../tools/upload-cli/oauth');
    const key = __oauth.connectionKey(origin, 'saved');
    const storePath = join(directoryPath, `oauth-${key}.json`);
    await import('node:fs/promises').then(({ mkdir, writeFile }) => mkdir(directoryPath, { recursive: true }).then(() =>
      writeFile(storePath, JSON.stringify({ origin, resource: origin + '/api/v1', scopes: [], accessToken: 'a'.repeat(32), accessExpiresAt: Date.now() + 60_000, refreshToken: 'r'.repeat(32) }), { mode: 0o600 })));
    vi.stubGlobal('fetch', vi.fn(async (input: string | URL) => {
      const url = String(input);
      if (url.endsWith('/.well-known/oauth-protected-resource/api/v1')) return metadata()[0]!;
      if (url.endsWith('/.well-known/oauth-authorization-server/mcp/oauth')) return metadata()[1]!;
      return new Response(null, { status: 503 });
    }));
    vi.spyOn(process.stderr, 'write').mockImplementation(() => true);
    await logoutCli(origin, 'saved');
    await expect(readFile(storePath, 'utf8')).rejects.toMatchObject({ code: 'ENOENT' });
  });

  it('requires a fresh login for a connection marked after an uncertain refresh', async () => {
    await prepare();
    const { __oauth } = await import('../tools/upload-cli/oauth');
    const key = __oauth.connectionKey(origin, 'uncertain');
    const storePath = join(directory!, `oauth-${key}.json`);
    await import('node:fs/promises').then(({ mkdir, writeFile }) => mkdir(directory!, { recursive: true }).then(() =>
      writeFile(storePath, JSON.stringify({
        origin, resource: origin + '/api/v1', scopes: ['uploads.create'],
        accessToken: 'a'.repeat(32), accessExpiresAt: Date.now() - 1, refreshToken: 'r'.repeat(32),
        refreshPendingAt: Date.now(),
      }), { mode: 0o600 })));
    const fetch = vi.fn();
    vi.stubGlobal('fetch', fetch);
    await expect(openCliSession(origin, 'uncertain')).rejects.toThrow('requires auth login');
    expect(fetch).not.toHaveBeenCalled();
  });
});
