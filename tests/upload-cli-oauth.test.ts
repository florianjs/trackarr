import { afterEach, describe, expect, it, vi } from 'vitest';
import { mkdir, mkdtemp, readFile, readdir, rename, rm, unlink, utimes, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { hasCliProfile, loginCli, logoutCli, openCliSession } from '../tools/upload-cli/oauth';
import { connectImport, sameTrackerOrigin } from '../tools/upload-cli/connection';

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

async function writeConnection(profile: string, connection: Record<string, unknown>) {
  const { __oauth } = await import('../tools/upload-cli/oauth');
  const path = join(directory!, `oauth-${__oauth.connectionKey(origin, profile)}.json`);
  await mkdir(directory!, { recursive: true });
  await writeFile(path, JSON.stringify(connection), { mode: 0o600 });
  return path;
}

async function writeActiveConnection(profile: string, connection: Record<string, unknown>) {
  const { __oauth } = await import('../tools/upload-cli/oauth');
  const key = __oauth.connectionKey(origin, profile);
  const connectionId = connection.connectionId as string;
  if (!connectionId) throw new Error('An active test connection needs an identifier');
  await mkdir(directory!, { recursive: true });
  await writeFile(__oauth.connectionStatePath(key, connectionId), JSON.stringify(connection), { mode: 0o600 });
  await writeFile(join(directory!, `oauth-${key}.json`), JSON.stringify({ connectionId }), { mode: 0o600 });
  return key;
}

async function readActiveConnection(profile: string) {
  const { __oauth } = await import('../tools/upload-cli/oauth');
  const key = __oauth.connectionKey(origin, profile);
  const pointers = (await readdir(directory!))
    .map(name => ({ name, match: new RegExp(`^oauth-${key}\\.(\\d+)\\.profile\\.json$`).exec(name) }))
    .filter((entry): entry is { name: string; match: RegExpExecArray } => Boolean(entry.match))
    .sort((left, right) => Number(right.match[1]) - Number(left.match[1]));
  const pointer = JSON.parse(await readFile(pointers[0]
    ? join(directory!, pointers[0].name)
    : join(directory!, `oauth-${key}.json`), 'utf8'));
  const states = (await readdir(directory!))
    .map(name => ({ name, match: new RegExp(`^oauth-${key}-${pointer.connectionId}\\.(\\d+)\\.json$`).exec(name) }))
    .filter((entry): entry is { name: string; match: RegExpExecArray } => Boolean(entry.match))
    .sort((left, right) => Number(right.match[1]) - Number(left.match[1]));
  const path = states[0]
    ? join(directory!, states[0].name)
    : __oauth.connectionStatePath(key, pointer.connectionId);
  return JSON.parse(await readFile(path, 'utf8'));
}

async function readActiveProfile(profile: string) {
  const { __oauth } = await import('../tools/upload-cli/oauth');
  const key = __oauth.connectionKey(origin, profile);
  const pointers = (await readdir(directory!))
    .map(name => ({ name, match: new RegExp(`^oauth-${key}\\.(\\d+)\\.profile\\.json$`).exec(name) }))
    .filter((entry): entry is { name: string; match: RegExpExecArray } => Boolean(entry.match))
    .sort((left, right) => Number(right.match[1]) - Number(left.match[1]));
  return JSON.parse(await readFile(pointers[0]
    ? join(directory!, pointers[0].name)
    : join(directory!, `oauth-${key}.json`), 'utf8'));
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
  it('recognizes canonical spellings of the same saved tracker origin', () => {
    expect(sameTrackerOrigin('https://TRACKER.example:443', origin)).toBe(true);
    expect(sameTrackerOrigin('https://tracker.example', origin)).toBe(true);
    expect(sameTrackerOrigin('https://other.example', origin)).toBe(false);
    expect(sameTrackerOrigin('https://tracker.example/old-path', origin)).toBe(false);
    expect(sameTrackerOrigin('not-a-url', origin)).toBe(false);
  });

  it('keeps a revoked profile visible to prevent a legacy-key fallback', async () => {
    await prepare();
    await writeActiveConnection('revoked', {
      connectionId: 'cccccccc-cccc-4ccc-8ccc-cccccccccccc', origin, resource: origin + '/api/v1', scopes: [],
      accessToken: 'a'.repeat(32), accessExpiresAt: Date.now() + 600_000, refreshToken: 'r'.repeat(32),
    });
    vi.stubGlobal('fetch', vi.fn(async (input: string | URL) => {
      const url = String(input);
      if (url.endsWith('/.well-known/oauth-protected-resource/api/v1')) return metadata()[0]!;
      if (url.endsWith('/.well-known/oauth-authorization-server/mcp/oauth')) return metadata()[1]!;
      if (url.endsWith('/token/revocation')) return response({});
      throw new Error(`unexpected ${url}`);
    }));
    await logoutCli(origin, 'revoked');
    expect(await hasCliProfile(origin, 'revoked')).toBe(true);
    await expect(openCliSession(origin, 'revoked')).resolves.toBeNull();
    await expect(connectImport(origin, 'revoked', undefined, 'tk_' + 'a'.repeat(40)))
      .rejects.toThrow('Authorize this profile first');
    expect((await readActiveProfile('revoked')).connectionId).toBe('cccccccc-cccc-4ccc-8ccc-cccccccccccc');
  });

  it('prefers a newer profile pointer over an older pointer written later', async () => {
    await prepare();
    const { __oauth } = await import('../tools/upload-cli/oauth');
    const key = __oauth.connectionKey(origin, 'pointer-generations');
    const older = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd';
    const newer = 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee';
    await writeActiveConnection('pointer-generations', {
      connectionId: older, origin, resource: origin + '/api/v1', scopes: [],
      accessToken: 'a'.repeat(32), accessExpiresAt: Date.now() + 600_000, refreshToken: 'r'.repeat(32),
    });
    await writeFile(__oauth.connectionStatePath(key, newer), JSON.stringify({
      connectionId: newer, origin, resource: origin + '/api/v1', scopes: [],
      accessToken: 'b'.repeat(32), accessExpiresAt: Date.now() + 600_000, refreshToken: 's'.repeat(32),
    }), { mode: 0o600 });
    await writeFile(__oauth.connectionProfileGenerationPath(key, 2), JSON.stringify({ connectionId: newer }), { mode: 0o600 });
    await writeFile(__oauth.connectionProfileGenerationPath(key, 1), JSON.stringify({ connectionId: older }), { mode: 0o600 });
    const fetch = vi.fn(async () => response({ version: 1, actions: [] }));
    vi.stubGlobal('fetch', fetch);
    const session = await openCliSession(origin, 'pointer-generations');
    await expect(session!.request('/api/v1/actions')).resolves.toMatchObject({ status: 200 });
    expect(new Headers(fetch.mock.calls[0]![1]?.headers).get('authorization')).toBe(`Bearer ${'b'.repeat(32)}`);
  });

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
    const connection = await readActiveConnection('seedbox');
    expect(JSON.stringify(connection)).toContain('s'.repeat(32));
    expect(JSON.stringify(connection)).not.toContain('r'.repeat(32));
    expect(connection.connectionId).toMatch(/^[0-9a-f-]{36}$/i);
  });

  it.each([false, true])('keeps a replacement login when revocation is uncertain with an inline profile = %s', async inline => {
    await prepare();
    const { __oauth } = await import('../tools/upload-cli/oauth');
    const key = __oauth.connectionKey(origin, 'replace-warning');
    const previous = {
      origin, resource: origin + '/api/v1', scopes: [],
      accessToken: 'a'.repeat(32), accessExpiresAt: Date.now() + 600_000, refreshToken: 'r'.repeat(32),
    };
    if (inline) await writeConnection('replace-warning', previous);
    else await writeActiveConnection('replace-warning', { ...previous, connectionId: 'abababab-abab-4bab-8bab-abababababab' });
    vi.useFakeTimers();
    vi.stubGlobal('fetch', vi.fn(async (input: string | URL) => {
      const url = String(input);
      if (url.endsWith('/.well-known/oauth-protected-resource/api/v1')) return metadata()[0]!;
      if (url.endsWith('/.well-known/oauth-authorization-server/mcp/oauth')) return metadata()[1]!;
      if (url.endsWith('/device/auth')) return response({
        device_code: 'd'.repeat(32), user_code: 'ABCD-EFGH', verification_uri: origin + '/mcp/oauth/device',
        expires_in: 300, interval: 1,
      });
      if (url.endsWith('/token/revocation')) return response({ error: 'temporarily_unavailable' }, 503);
      if (url.endsWith('/token')) return response({
        access_token: 'b'.repeat(32), token_type: 'Bearer', expires_in: 600, refresh_token: 's'.repeat(32),
      });
      throw new Error(`unexpected ${url}`);
    }));
    const output = vi.spyOn(process.stderr, 'write').mockImplementation(() => true);
    const login = loginCli(origin, 'replace-warning', ['uploads.create']);
    await vi.advanceTimersByTimeAsync(1_000);
    await login;
    vi.useRealTimers();
    const current = await readActiveConnection('replace-warning');
    expect(current.connectionId).not.toBe('abababab-abab-4bab-8bab-abababababab');
    expect(current.accessToken).toBe('b'.repeat(32));
    expect(output).toHaveBeenCalledWith(expect.stringContaining('Run auth login again with the same profile'));
    const { retireConnectionIds } = await readActiveProfile('replace-warning');
    expect(retireConnectionIds).toHaveLength(1);
    expect(retireConnectionIds[0]).not.toBe(current.connectionId);
    const pendingFile = (await readdir(directory!)).find(name => name.startsWith(`oauth-${key}-${retireConnectionIds[0]}.`));
    expect(pendingFile).toBeDefined();
    expect(await readFile(join(directory!, pendingFile!), 'utf8')).toContain('a'.repeat(32));
  });

  it('recovers a new grant when its profile lock is unavailable', async () => {
    await prepare();
    const { __oauth } = await import('../tools/upload-cli/oauth');
    const key = __oauth.connectionKey(origin, 'busy');
    const lockPath = join(directory!, `.refresh-${key}.1.lock`);
    vi.useFakeTimers();
    await mkdir(lockPath);
    const revoked: string[] = [];
    vi.stubGlobal('fetch', vi.fn(async (input: string | URL, init: RequestInit = {}) => {
      const url = String(input);
      if (url.endsWith('/.well-known/oauth-protected-resource/api/v1')) return metadata()[0]!;
      if (url.endsWith('/.well-known/oauth-authorization-server/mcp/oauth')) return metadata()[1]!;
      if (url.endsWith('/device/auth')) return response({
        device_code: 'd'.repeat(32), user_code: 'ABCD-EFGH', verification_uri: origin + '/mcp/oauth/device',
        expires_in: 300, interval: 1,
      });
      if (url.endsWith('/token')) return response({
        access_token: 'a'.repeat(32), token_type: 'Bearer', expires_in: 600, refresh_token: 'r'.repeat(32),
      });
      if (url.endsWith('/token/revocation')) {
        revoked.push(new URLSearchParams(String(init.body)).get('token')!);
        return response({}, revoked.length === 1 ? 503 : 200);
      }
      throw new Error(`unexpected ${url}`);
    }));
    const output = vi.spyOn(process.stderr, 'write').mockImplementation(() => true);
    const login = loginCli(origin, 'busy', ['uploads.create']);
    const rejected = expect(login).rejects.toMatchObject({ code: 'EISDIR' });
    await vi.advanceTimersByTimeAsync(1_000);
    await rejected;
    vi.useRealTimers();
    expect(revoked).toEqual(['r'.repeat(32)]);
    expect(output).toHaveBeenCalledWith(expect.stringContaining('same profile to retry'));
    expect(await hasCliProfile(origin, 'busy')).toBe(false);
    const detached = (await readdir(directory!)).find(name => name.startsWith(`oauth-${key}-`) && name.endsWith('.json'));
    expect(detached).toBeDefined();
    await rm(lockPath, { recursive: true });
    await logoutCli(origin, 'busy');
    expect(revoked).toEqual(['r'.repeat(32), 'r'.repeat(32)]);
    expect(await hasCliProfile(origin, 'busy')).toBe(true);
    await expect(openCliSession(origin, 'busy')).resolves.toBeNull();
    await expect(readFile(join(directory!, detached!), 'utf8')).rejects.toMatchObject({ code: 'ENOENT' });
  });

  it('retires an interrupted device login when replacing a profile', async () => {
    await prepare();
    const { __oauth } = await import('../tools/upload-cli/oauth');
    const currentId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
    const detachedId = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
    const prior = {
      origin, resource: origin + '/api/v1', scopes: [],
      accessToken: 'a'.repeat(32), accessExpiresAt: Date.now() + 600_000, refreshToken: 'r'.repeat(32),
    };
    const key = await writeActiveConnection('interrupted', { ...prior, connectionId: currentId });
    const detached = __oauth.connectionStateGenerationPath(key, detachedId, 1);
    await writeFile(detached, JSON.stringify({
      ...prior, connectionId: detachedId, refreshToken: 's'.repeat(32),
    }), { mode: 0o600 });
    vi.useFakeTimers();
    const revoked: string[] = [];
    vi.stubGlobal('fetch', vi.fn(async (input: string | URL, init: RequestInit = {}) => {
      const url = String(input);
      if (url.endsWith('/.well-known/oauth-protected-resource/api/v1')) return metadata()[0]!;
      if (url.endsWith('/.well-known/oauth-authorization-server/mcp/oauth')) return metadata()[1]!;
      if (url.endsWith('/device/auth')) return response({
        device_code: 'd'.repeat(32), user_code: 'ABCD-EFGH', verification_uri: origin + '/mcp/oauth/device',
        expires_in: 300, interval: 1,
      });
      if (url.endsWith('/token')) return response({
        access_token: 'b'.repeat(32), token_type: 'Bearer', expires_in: 600, refresh_token: 't'.repeat(32),
      });
      if (url.endsWith('/token/revocation')) {
        revoked.push(new URLSearchParams(String(init.body)).get('token')!);
        return response({});
      }
      throw new Error(`unexpected ${url}`);
    }));
    vi.spyOn(process.stderr, 'write').mockImplementation(() => true);
    const login = loginCli(origin, 'interrupted', ['uploads.create']);
    await vi.advanceTimersByTimeAsync(1_000);
    await login;
    expect(revoked.sort()).toEqual(['r'.repeat(32), 's'.repeat(32)]);
    expect((await readActiveConnection('interrupted')).refreshToken).toBe('t'.repeat(32));
    await expect(readFile(detached, 'utf8')).rejects.toMatchObject({ code: 'ENOENT' });
  });

  it('does not save a denied device authorization', async () => {
    await prepare();
    vi.useFakeTimers();
    vi.stubGlobal('fetch', vi.fn(async (input: string | URL, init: RequestInit = {}) => {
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

  it('keeps locally disabled credentials for a repeated uncertain logout', async () => {
    await prepare();
    const directoryPath = directory!;
    const { __oauth } = await import('../tools/upload-cli/oauth');
    const key = __oauth.connectionKey(origin, 'saved');
    await import('node:fs/promises').then(({ mkdir, writeFile }) => mkdir(directoryPath, { recursive: true }).then(() =>
      writeFile(join(directoryPath, `oauth-${key}.json`), JSON.stringify({
        origin, resource: origin + '/api/v1', scopes: [], accessToken: 'a'.repeat(32), accessExpiresAt: Date.now() + 60_000,
        refreshToken: 'r'.repeat(32), refreshPendingAt: Date.now(), reauthRequired: true,
      }), { mode: 0o600 })));
    let revocations = 0;
    vi.stubGlobal('fetch', vi.fn(async (input: string | URL) => {
      const url = String(input);
      if (url.endsWith('/.well-known/oauth-protected-resource/api/v1')) return metadata()[0]!;
      if (url.endsWith('/.well-known/oauth-authorization-server/mcp/oauth')) return metadata()[1]!;
      if (url.endsWith('/token/revocation')) {
        revocations++;
        return response({}, revocations === 1 ? 503 : 200);
      }
      throw new Error(`unexpected ${url}`);
    }));
    const output = vi.spyOn(process.stderr, 'write').mockImplementation(() => true);
    await logoutCli(origin, 'saved');
    await expect(openCliSession(origin, 'saved')).resolves.toBeNull();
    const profile = await readActiveProfile('saved');
    await expect(readFile(__oauth.connectionStateGenerationPath(key, profile.connectionId, 1), 'utf8'))
      .resolves.toContain('refreshToken');
    expect(output).toHaveBeenCalledWith(expect.stringContaining('Run logout again'));
    await logoutCli(origin, 'saved');
    await expect(readFile(__oauth.connectionStateGenerationPath(key, profile.connectionId, 1), 'utf8'))
      .rejects.toMatchObject({ code: 'ENOENT' });
    expect(revocations).toBe(2);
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

  it('keeps an uncertain refresh marker after a server error', async () => {
    await prepare();
    const { __oauth } = await import('../tools/upload-cli/oauth');
    const key = await writeActiveConnection('server-error', {
      connectionId: '88888888-8888-4888-8888-888888888888', origin, resource: origin + '/api/v1', scopes: [],
      accessToken: 'a'.repeat(32), accessExpiresAt: Date.now() - 1, refreshToken: 'r'.repeat(32),
    });
    vi.stubGlobal('fetch', vi.fn(async (input: string | URL) => {
      const url = String(input);
      if (url.endsWith('/.well-known/oauth-protected-resource/api/v1')) return metadata()[0]!;
      if (url.endsWith('/.well-known/oauth-authorization-server/mcp/oauth')) return metadata()[1]!;
      if (url.endsWith('/token')) return response({ error: 'server_error' }, 500);
      throw new Error(`unexpected ${url}`);
    }));
    const session = await openCliSession(origin, 'server-error');
    await expect(session!.request('/api/v1/actions')).rejects.toThrow('HTTP 500');
    const stored = await readActiveConnection('server-error');
    expect(stored.refreshPendingAt).toEqual(expect.any(Number));
    expect(stored.refreshId).toMatch(/^[0-9a-f-]{36}$/i);
    await expect(readFile(__oauth.connectionStatePath(key, stored.connectionId), 'utf8'))
      .rejects.toMatchObject({ code: 'ENOENT' });
  });

  it('clears a refresh marker after a rate limit response', async () => {
    await prepare();
    const { __oauth } = await import('../tools/upload-cli/oauth');
    const key = await writeActiveConnection('rate-limit', {
      connectionId: '99999999-9999-4999-8999-999999999999', origin, resource: origin + '/api/v1', scopes: [],
      accessToken: 'a'.repeat(32), accessExpiresAt: Date.now() - 1, refreshToken: 'r'.repeat(32),
    });
    vi.stubGlobal('fetch', vi.fn(async (input: string | URL) => {
      const url = String(input);
      if (url.endsWith('/.well-known/oauth-protected-resource/api/v1')) return metadata()[0]!;
      if (url.endsWith('/.well-known/oauth-authorization-server/mcp/oauth')) return metadata()[1]!;
      if (url.endsWith('/token')) return response({ error: 'slow_down' }, 429);
      throw new Error(`unexpected ${url}`);
    }));
    const session = await openCliSession(origin, 'rate-limit');
    await expect(session!.request('/api/v1/actions')).rejects.toThrow('HTTP 429');
    const stored = await readActiveConnection('rate-limit');
    expect(stored.refreshPendingAt).toBeUndefined();
    expect(stored.refreshId).toBeUndefined();
  });

  it('keeps a completed refresh when a newer lock has no newer state', async () => {
    await prepare();
    const { __oauth } = await import('../tools/upload-cli/oauth');
    const connectionId = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
    const key = await writeActiveConnection('takeover', {
      connectionId, origin, resource: origin + '/api/v1', scopes: [],
      accessToken: 'a'.repeat(32), accessExpiresAt: Date.now() - 1, refreshToken: 'r'.repeat(32),
    });
    let resolveToken: ((value: Response) => void) | undefined;
    const started = new Promise<void>(resolve => {
      vi.stubGlobal('fetch', vi.fn(async (input: string | URL) => {
        const url = String(input);
        if (url.endsWith('/.well-known/oauth-protected-resource/api/v1')) return metadata()[0]!;
        if (url.endsWith('/.well-known/oauth-authorization-server/mcp/oauth')) return metadata()[1]!;
        if (url.endsWith('/token')) {
          resolve();
          return new Promise<Response>(done => { resolveToken = done; });
        }
        if (url.endsWith('/api/v1/actions')) return response({ version: 1, actions: [] });
        throw new Error(`unexpected ${url}`);
      }));
    });
    const session = await openCliSession(origin, 'takeover');
    const request = session!.request('/api/v1/actions');
    await started;
    await writeFile(join(directory!, `.refresh-${key}.2.lock`), `successor ${Date.now()}\n`, { mode: 0o600 });
    resolveToken!(response({ access_token: 'b'.repeat(32), token_type: 'Bearer', expires_in: 600, refresh_token: 's'.repeat(32) }));
    await expect(request).resolves.toMatchObject({ status: 200 });
    const stored = await readActiveConnection('takeover');
    expect(stored.accessToken).toBe('b'.repeat(32));
    expect(stored.refreshToken).toBe('s'.repeat(32));
    expect(stored.refreshPendingAt).toBeUndefined();
  });

  it('prefers a newer generation state over an older state written later', async () => {
    await prepare();
    const { __oauth } = await import('../tools/upload-cli/oauth');
    const connectionId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
    const key = await writeActiveConnection('generations', {
      connectionId, origin, resource: origin + '/api/v1', scopes: [],
      accessToken: 'legacy'.repeat(6), accessExpiresAt: Date.now() + 600_000, refreshToken: 'r'.repeat(32),
    });
    await writeFile(__oauth.connectionStateGenerationPath(key, connectionId, 2), JSON.stringify({
      connectionId, origin, resource: origin + '/api/v1', scopes: [],
      accessToken: 'newer'.repeat(6), accessExpiresAt: Date.now() + 600_000, refreshToken: 's'.repeat(32),
    }), { mode: 0o600 });
    await writeFile(__oauth.connectionStateGenerationPath(key, connectionId, 1), JSON.stringify({
      connectionId, origin, resource: origin + '/api/v1', scopes: [],
      accessToken: 'older'.repeat(6), accessExpiresAt: Date.now() + 600_000, refreshToken: 't'.repeat(32),
    }), { mode: 0o600 });
    const fetch = vi.fn(async (_input: string | URL, _init?: RequestInit) => response({ version: 1, actions: [] }));
    vi.stubGlobal('fetch', fetch);
    const session = await openCliSession(origin, 'generations');
    await expect(session!.request('/api/v1/actions')).resolves.toMatchObject({ status: 200 });
    expect(new Headers(fetch.mock.calls[0]![1]?.headers).get('authorization')).toBe(`Bearer ${'newer'.repeat(6)}`);
  });

  it('waits for another process to finish a refresh before rejecting the saved profile', async () => {
    await prepare();
    const { __oauth } = await import('../tools/upload-cli/oauth');
    const key = __oauth.connectionKey(origin, 'shared');
    const lock = join(directory!, `.refresh-${key}.lock`);
    await writeActiveConnection('shared', {
      connectionId: '11111111-1111-4111-8111-111111111111', origin, resource: origin + '/api/v1', scopes: [],
      accessToken: 'a'.repeat(32), accessExpiresAt: Date.now() - 1, refreshToken: 'r'.repeat(32), refreshPendingAt: Date.now(),
    });
    await writeFile(lock, `${process.pid} ${Date.now()}\n`, { mode: 0o600 });
    const waiting = openCliSession(origin, 'shared');
    setTimeout(() => {
      void writeActiveConnection('shared', {
        connectionId: '11111111-1111-4111-8111-111111111111', origin, resource: origin + '/api/v1', scopes: [],
        accessToken: 'b'.repeat(32), accessExpiresAt: Date.now() + 600_000, refreshToken: 's'.repeat(32),
      }).then(() => unlink(lock));
    }, 10);
    await expect(waiting).resolves.not.toBeNull();
  });

  it('does not let a replacement login change the authority of a running CLI session', async () => {
    await prepare();
    await writeActiveConnection('authority', {
      connectionId: '11111111-1111-4111-8111-111111111111', origin, resource: origin + '/api/v1', scopes: [],
      accessToken: 'a'.repeat(32), accessExpiresAt: Date.now() + 600_000, refreshToken: 'r'.repeat(32),
    });
    const session = await openCliSession(origin, 'authority');
    await writeActiveConnection('authority', {
      connectionId: '22222222-2222-4222-8222-222222222222', origin, resource: origin + '/api/v1', scopes: [],
      accessToken: 'b'.repeat(32), accessExpiresAt: Date.now() + 600_000, refreshToken: 's'.repeat(32),
    });
    const fetch = vi.fn();
    vi.stubGlobal('fetch', fetch);
    await expect(session!.request('/api/v1/import/config')).rejects.toThrow('connection changed during this CLI run');
    expect(fetch).not.toHaveBeenCalled();
  });

  it('recovers an unstamped stale profile lock', async () => {
    await prepare();
    const { __oauth } = await import('../tools/upload-cli/oauth');
    const key = __oauth.connectionKey(origin, 'stale');
    const lock = join(directory!, `.refresh-${key}.lock`);
    await writeActiveConnection('stale', {
      connectionId: '33333333-3333-4333-8333-333333333333', origin, resource: origin + '/api/v1', scopes: [],
      accessToken: 'a'.repeat(32), accessExpiresAt: Date.now() - 1, refreshToken: 'r'.repeat(32),
    });
    await writeFile(lock, '', { mode: 0o600 });
    await utimes(lock, new Date(Date.now() - 121_000), new Date(Date.now() - 121_000));
    vi.stubGlobal('fetch', vi.fn(async (input: string | URL) => {
      const url = String(input);
      if (url.endsWith('/.well-known/oauth-protected-resource/api/v1')) return metadata()[0]!;
      if (url.endsWith('/.well-known/oauth-authorization-server/mcp/oauth')) return metadata()[1]!;
      if (url.endsWith('/token')) return response({ access_token: 'b'.repeat(32), token_type: 'Bearer', expires_in: 600, refresh_token: 's'.repeat(32) });
      if (url.endsWith('/api/v1/actions')) return response({ version: 1, actions: [] });
      throw new Error(`unexpected ${url}`);
    }));
    const session = await openCliSession(origin, 'stale');
    await expect(session!.request('/api/v1/actions')).resolves.toMatchObject({ status: 200 });
  });

  it('serializes two contenders recovering the same stale lock', async () => {
    await prepare();
    const { __oauth } = await import('../tools/upload-cli/oauth');
    const key = __oauth.connectionKey(origin, 'contended');
    const lock = join(directory!, `.refresh-${key}.lock`);
    await writeConnection('contended', {
      origin, resource: origin + '/api/v1', scopes: [],
      accessToken: 'a'.repeat(32), accessExpiresAt: Date.now() + 600_000, refreshToken: 'r'.repeat(32),
    });
    await writeFile(lock, '', { mode: 0o600 });
    await utimes(lock, new Date(Date.now() - 121_000), new Date(Date.now() - 121_000));
    const [first, second] = await Promise.all([
      openCliSession(origin, 'contended'),
      openCliSession(origin, 'contended'),
    ]);
    expect(first).not.toBeNull();
    expect(second).not.toBeNull();
    const current = await readActiveProfile('contended');
    expect(current.connectionId).toMatch(/^[0-9a-f-]{36}$/i);
    const slots = (await readdir(directory!)).filter(name => new RegExp(`^\\.refresh-${key}\\.\\d+\\.lock$`).test(name));
    expect(slots).toHaveLength(1);
  });

  it('keeps a replacement profile when an old refresh finishes late', async () => {
    await prepare();
    const { __oauth } = await import('../tools/upload-cli/oauth');
    const key = __oauth.connectionKey(origin, 'replaced');
    await writeActiveConnection('replaced', {
      connectionId: '44444444-4444-4444-8444-444444444444', origin, resource: origin + '/api/v1', scopes: [],
      accessToken: 'a'.repeat(32), accessExpiresAt: Date.now() - 1, refreshToken: 'r'.repeat(32),
    });
    let resolveToken: ((value: Response) => void) | undefined;
    let tokenRequested: (() => void) | undefined;
    const revoked: string[] = [];
    const tokenResponse = new Promise<Response>((resolve) => { resolveToken = resolve; });
    const tokenStarted = new Promise<void>((resolve) => { tokenRequested = resolve; });
    vi.stubGlobal('fetch', vi.fn(async (input: string | URL, init: RequestInit = {}) => {
      const url = String(input);
      if (url.endsWith('/.well-known/oauth-protected-resource/api/v1')) return metadata()[0]!;
      if (url.endsWith('/.well-known/oauth-authorization-server/mcp/oauth')) return metadata()[1]!;
      if (url.endsWith('/token')) { tokenRequested!(); return tokenResponse; }
      if (url.endsWith('/token/revocation')) {
        revoked.push(String(init.body));
        return response({});
      }
      throw new Error(`unexpected ${url}`);
    }));
    const session = await openCliSession(origin, 'replaced');
    const pending = session!.request('/api/v1/actions');
    await tokenStarted;
    await writeActiveConnection('replaced', {
      connectionId: '55555555-5555-4555-8555-555555555555', origin, resource: origin + '/api/v1', scopes: [],
      accessToken: 'b'.repeat(32), accessExpiresAt: Date.now() + 600_000, refreshToken: 's'.repeat(32),
    });
    resolveToken!(response({ access_token: 'c'.repeat(32), token_type: 'Bearer', expires_in: 600, refresh_token: 't'.repeat(32) }));
    await expect(pending).rejects.toThrow('connection changed during this CLI run');
    const profile = await readActiveProfile('replaced');
    const current = JSON.parse(await readFile(__oauth.connectionStatePath(key, profile.connectionId), 'utf8'));
    expect(current.connectionId).toBe('55555555-5555-4555-8555-555555555555');
    expect(revoked.join('&')).toContain('t'.repeat(32));
    await expect(readFile(__oauth.connectionStatePath(key, '44444444-4444-4444-8444-444444444444'), 'utf8'))
      .rejects.toMatchObject({ code: 'ENOENT' });
  });

  it('keeps a replaced refresh token until revocation is confirmed', async () => {
    await prepare();
    const { __oauth } = await import('../tools/upload-cli/oauth');
    const key = __oauth.connectionKey(origin, 'pointer');
    await writeActiveConnection('pointer', {
      connectionId: '66666666-6666-4666-8666-666666666666', origin, resource: origin + '/api/v1', scopes: [],
      accessToken: 'a'.repeat(32), accessExpiresAt: Date.now() - 1, refreshToken: 'r'.repeat(32),
    });
    let resolveToken: ((value: Response) => void) | undefined;
    let tokenRequested: (() => void) | undefined;
    const revoked: string[] = [];
    const tokenResponse = new Promise<Response>((resolve) => { resolveToken = resolve; });
    const tokenStarted = new Promise<void>((resolve) => { tokenRequested = resolve; });
    vi.stubGlobal('fetch', vi.fn(async (input: string | URL, init: RequestInit = {}) => {
      const url = String(input);
      if (url.endsWith('/.well-known/oauth-protected-resource/api/v1')) return metadata()[0]!;
      if (url.endsWith('/.well-known/oauth-authorization-server/mcp/oauth')) return metadata()[1]!;
      if (url.endsWith('/token')) { tokenRequested!(); return tokenResponse; }
      if (url.endsWith('/token/revocation')) {
        revoked.push(String(init.body));
        return response({ error: 'temporarily_unavailable' }, 503);
      }
      throw new Error(`unexpected ${url}`);
    }));
    const session = await openCliSession(origin, 'pointer');
    const pending = session!.request('/api/v1/actions');
    await tokenStarted;
    // A delayed refresh can lose its generation lock after another process
    // completes a replacement login. This stale successor forces a fresh
    // generation for the retirement record without waiting on a live lock.
    await writeFile(join(directory!, `.refresh-${key}.2.lock`), `${process.pid} 0\n`, { mode: 0o600 });
    await writeActiveConnection('pointer', {
      connectionId: '77777777-7777-4777-8777-777777777777', origin, resource: origin + '/api/v1', scopes: [],
      accessToken: 'b'.repeat(32), accessExpiresAt: Date.now() + 600_000, refreshToken: 's'.repeat(32),
    });
    resolveToken!(response({ access_token: 'c'.repeat(32), token_type: 'Bearer', expires_in: 600, refresh_token: 't'.repeat(32) }));
    await expect(pending).rejects.toThrow('connection changed during this CLI run');
    const profile = await readActiveProfile('pointer');
    expect(profile.connectionId).toBe('77777777-7777-4777-8777-777777777777');
    expect(profile.retireConnectionIds).toEqual(['66666666-6666-4666-8666-666666666666']);
    const current = JSON.parse(await readFile(__oauth.connectionStatePath(key, profile.connectionId), 'utf8'));
    expect(current.accessToken).toBe('b'.repeat(32));
    expect(revoked.join('&')).toContain('t'.repeat(32));
    const retiredName = (await readdir(directory!))
      .map(name => ({ name, match: new RegExp(`^oauth-${key}-66666666-6666-4666-8666-666666666666\\.(\\d+)\\.json$`).exec(name) }))
      .filter((entry): entry is { name: string; match: RegExpExecArray } => Boolean(entry.match))
      .sort((left, right) => Number(right.match[1]) - Number(left.match[1]))[0]?.name;
    expect(retiredName).toBeDefined();
    const retained = await readFile(join(directory!, retiredName!), 'utf8');
    expect(retained).toContain('t'.repeat(32));
  });

  it('keeps a late refresh result when logout already revoked its connection', async () => {
    await prepare();
    const { __oauth } = await import('../tools/upload-cli/oauth');
    const key = __oauth.connectionKey(origin, 'logout-first');
    const connectionId = '88888888-8888-4888-8888-888888888888';
    await writeActiveConnection('logout-first', {
      connectionId, origin, resource: origin + '/api/v1', scopes: [],
      accessToken: 'a'.repeat(32), accessExpiresAt: Date.now() - 1, refreshToken: 'r'.repeat(32),
    });
    let resolveToken: ((value: Response) => void) | undefined;
    let tokenRequested: (() => void) | undefined;
    const tokenResponse = new Promise<Response>((resolve) => { resolveToken = resolve; });
    const revoked: string[] = [];
    const tokenStarted = new Promise<void>((resolve) => { tokenRequested = resolve; });
    vi.stubGlobal('fetch', vi.fn(async (input: string | URL, init: RequestInit = {}) => {
      const url = String(input);
      if (url.endsWith('/.well-known/oauth-protected-resource/api/v1')) return metadata()[0]!;
      if (url.endsWith('/.well-known/oauth-authorization-server/mcp/oauth')) return metadata()[1]!;
      if (url.endsWith('/token')) { tokenRequested!(); return tokenResponse; }
      if (url.endsWith('/token/revocation')) {
        revoked.push(String(init.body));
        return response({}, revoked.length === 2 ? 503 : 200);
      }
      throw new Error(`unexpected ${url}`);
    }));
    const session = await openCliSession(origin, 'logout-first');
    const pending = session!.request('/api/v1/actions');
    await tokenStarted;
    await writeFile(join(directory!, `.refresh-${key}.2.lock`), `${process.pid} 0\n`, { mode: 0o600 });
    await logoutCli(origin, 'logout-first');
    resolveToken!(response({ access_token: 'b'.repeat(32), token_type: 'Bearer', expires_in: 600, refresh_token: 't'.repeat(32) }));
    await expect(pending).rejects.toThrow('connection changed during this CLI run');
    await expect(openCliSession(origin, 'logout-first')).resolves.toBeNull();
    const profile = await readActiveProfile('logout-first');
    expect(profile.connectionId).toBe(connectionId);
    expect(profile.retireConnectionIds).toEqual([connectionId]);
    const retainedName = (await readdir(directory!))
      .map(name => ({ name, match: new RegExp(`^oauth-${key}-${connectionId}\\.(\\d+)\\.json$`).exec(name) }))
      .filter((entry): entry is { name: string; match: RegExpExecArray } => Boolean(entry.match))
      .sort((left, right) => Number(right.match[1]) - Number(left.match[1]))[0]?.name;
    expect(retainedName).toBeDefined();
    expect(await readFile(join(directory!, retainedName!), 'utf8')).toContain('t'.repeat(32));
    expect(revoked.join('&')).toContain('r'.repeat(32));
    expect(revoked.join('&')).toContain('t'.repeat(32));

    await logoutCli(origin, 'logout-first');
    expect(revoked).toHaveLength(3);
    expect(new URLSearchParams(revoked[2]).get('token')).toBe('t'.repeat(32));
    expect((await readActiveProfile('logout-first')).retireConnectionIds).toBeUndefined();
    await expect(readFile(join(directory!, retainedName!), 'utf8')).rejects.toMatchObject({ code: 'ENOENT' });
  });
});
