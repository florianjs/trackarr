import { createHash, randomUUID } from 'node:crypto';
import { access, mkdir, open, readFile, rename, unlink, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { CLI_IMPORT_CLIENT_ID } from '../../shared/utils/mcp';

const CLIENT_ID = CLI_IMPORT_CLIENT_ID;
const REST_PATH = '/api/v1';
const RESOURCE_METADATA_PATH = '/.well-known/oauth-protected-resource/api/v1';
const REFRESH_EARLY_MS = 60_000;
const LOCK_WAIT_MS = 100;
const LOCK_TIMEOUT_MS = 10_000;
const TOKEN_TIMEOUT_MS = 30_000;
const REFRESH_WAIT_MS = TOKEN_TIMEOUT_MS + 5_000;

export type CliSession = { request(path: string, init?: RequestInit): Promise<Response> };

type OAuthEndpoints = {
  origin: string;
  resource: string;
  tokenEndpoint: string;
  revocationEndpoint?: string;
  deviceAuthorizationEndpoint: string;
};

type StoredConnection = {
  connectionId: string;
  origin: string;
  resource: string;
  scopes: string[];
  accessToken: string;
  accessExpiresAt: number;
  refreshToken: string;
  reauthRequired?: boolean;
};

type ProfileState = {
  connection?: StoredConnection;
  disabled?: boolean;
  pendingRevocations?: StoredConnection[];
};

function cliError(message: string) { return new Error(`Trackarr authorization: ${message}`); }

function configDirectory() {
  return process.env.TRACKARR_CONFIG_DIR || join(process.env.XDG_CONFIG_HOME || join(homedir(), '.config'), 'trackarr-upload');
}

function profileName(value: string) {
  if (!/^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/.test(value)) throw cliError('profile names use 1–64 letters, digits, underscores or hyphens');
  return value;
}

function normalOrigin(value: string) {
  let url: URL;
  try { url = new URL(value); } catch { throw cliError('tracker URL is invalid'); }
  const loopback = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
  if ((url.protocol !== 'https:' && !(loopback && url.protocol === 'http:')) ||
      url.pathname !== '/' || url.search || url.hash || url.username || url.password) {
    throw cliError('tracker URL must be an HTTPS origin, or an HTTP loopback origin for development');
  }
  return url.origin;
}

function sameOriginUrl(value: unknown, origin: string, label: string) {
  if (typeof value !== 'string') throw cliError(`${label} is missing`);
  let url: URL;
  try { url = new URL(value); } catch { throw cliError(`${label} is invalid`); }
  if (url.origin !== origin || url.username || url.password || url.hash) throw cliError(`${label} must use the tracker origin`);
  return url.href;
}

function connectionKey(origin: string, profile: string) {
  return createHash('sha256').update(`${origin}\n${profile}`).digest('hex');
}

function connectionPath(key: string) { return join(configDirectory(), `oauth-${key}.json`); }
function lockPath(key: string) { return join(configDirectory(), `.oauth-${key}.lock`); }

async function ensureDirectory() { await mkdir(configDirectory(), { recursive: true, mode: 0o700 }); }

async function writeJson(path: string, value: unknown) {
  await ensureDirectory();
  const temporary = `${path}.${process.pid}.${randomUUID()}.tmp`;
  try {
    await writeFile(temporary, JSON.stringify(value) + '\n', { mode: 0o600, flag: 'wx' });
    await rename(temporary, path);
  } finally {
    await unlink(temporary).catch(() => {});
  }
}

async function readJson(path: string) { return JSON.parse(await readFile(path, 'utf8')) as unknown; }

function validConnection(value: unknown, origin: string): value is StoredConnection {
  const connection = value as Partial<StoredConnection>;
  return Boolean(connection) && connection.origin === origin && connection.resource === origin + REST_PATH &&
    typeof connection.connectionId === 'string' && /^[0-9a-f-]{36}$/i.test(connection.connectionId) &&
    Array.isArray(connection.scopes) && connection.scopes.every(scope => typeof scope === 'string') &&
    typeof connection.accessToken === 'string' && connection.accessToken.length >= 20 && connection.accessToken.length <= 2048 &&
    typeof connection.accessExpiresAt === 'number' && Number.isSafeInteger(connection.accessExpiresAt) &&
    typeof connection.refreshToken === 'string' && connection.refreshToken.length >= 20 && connection.refreshToken.length <= 2048 &&
    (connection.reauthRequired === undefined || typeof connection.reauthRequired === 'boolean');
}

function validState(value: unknown, origin: string): value is ProfileState {
  const state = value as Partial<ProfileState>;
  return Boolean(state) && typeof state === 'object' &&
    (state.connection === undefined ? state.disabled === true : validConnection(state.connection, origin)) &&
    (state.disabled === undefined || typeof state.disabled === 'boolean') &&
    (state.pendingRevocations === undefined || Array.isArray(state.pendingRevocations) && state.pendingRevocations.every(item => validConnection(item, origin)));
}

async function readState(key: string, origin: string): Promise<ProfileState | undefined> {
  try {
    const state = await readJson(connectionPath(key));
    if (!validState(state, origin)) throw cliError('saved OAuth connection cannot be read');
    return state;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return undefined;
    throw error;
  }
}

async function readAfterRefresh(key: string, origin: string) {
  let state = await readState(key, origin);
  const deadline = performance.now() + REFRESH_WAIT_MS;
  // A refresh marks the profile before contacting the tracker. Wait for
  // its lock holder to publish the result, with a bound for an abandoned lock.
  while (state?.connection?.reauthRequired && !state.disabled && performance.now() < deadline) {
    try {
      await access(lockPath(key));
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
      return readState(key, origin);
    }
    await new Promise(resolve => setTimeout(resolve, LOCK_WAIT_MS));
    state = await readState(key, origin);
  }
  return state;
}

async function saveState(key: string, state: ProfileState) { await writeJson(connectionPath(key), state); }

async function acquireLock(key: string, timeoutMs = LOCK_TIMEOUT_MS) {
  await ensureDirectory();
  const path = lockPath(key);
  for (let attempt = 0; attempt < Math.ceil(timeoutMs / LOCK_WAIT_MS); attempt++) {
    try {
      const handle = await open(path, 'wx', 0o600);
      try {
        await handle.write(`${process.pid} ${Date.now()}\n`);
        await handle.close();
      } catch (error) {
        await handle.close().catch(() => {});
        await unlink(path).catch(() => {});
        throw error;
      }
      return () => unlink(path).catch(() => {});
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw cliError('cannot coordinate OAuth connection');
      await new Promise(resolve => setTimeout(resolve, LOCK_WAIT_MS));
    }
  }
  throw cliError(`another upload process is using this OAuth profile (${path}). Verify its process has stopped before removing this lock file`);
}

function form(values: Record<string, string>) { return new URLSearchParams(values).toString(); }

async function requestJson(url: string, init: RequestInit, label: string) {
  let response: Response;
  try { response = await fetch(url, { ...init, redirect: 'error', signal: AbortSignal.timeout(30_000) }); }
  catch { throw cliError(`${label} is unreachable`); }
  if (!response.ok) throw cliError(`${label} returned HTTP ${response.status}`);
  try { return await response.json() as Record<string, unknown>; }
  catch { throw cliError(`${label} returned invalid JSON`); }
}

async function requestToken(endpoint: string, values: Record<string, string>) {
  try {
    const response = await fetch(endpoint, {
      method: 'POST', redirect: 'error', signal: AbortSignal.timeout(TOKEN_TIMEOUT_MS),
      headers: { Accept: 'application/json', 'Content-Type': 'application/x-www-form-urlencoded' }, body: form(values),
    });
    return { response, body: await response.json().catch(() => null) as Record<string, unknown> | null };
  } catch { throw cliError('token endpoint is unreachable'); }
}

async function discover(base: string): Promise<OAuthEndpoints> {
  const origin = normalOrigin(base);
  const resource = origin + REST_PATH;
  const protectedMetadata = await requestJson(origin + RESOURCE_METADATA_PATH, { headers: { Accept: 'application/json' } }, 'REST resource metadata');
  if (protectedMetadata.resource !== resource || !Array.isArray(protectedMetadata.authorization_servers)) throw cliError('REST resource metadata does not match the tracker URL');
  const issuer = sameOriginUrl(protectedMetadata.authorization_servers[0], origin, 'authorization server');
  if (issuer !== origin + '/mcp/oauth') throw cliError('authorization server issuer is not supported by this CLI');
  const metadata = await requestJson(origin + '/.well-known/oauth-authorization-server/mcp/oauth', { headers: { Accept: 'application/json' } }, 'authorization server metadata');
  if (metadata.issuer !== issuer) throw cliError('authorization server metadata issuer does not match');
  if (Array.isArray(metadata.grant_types_supported) && !metadata.grant_types_supported.includes('urn:ietf:params:oauth:grant-type:device_code')) throw cliError('device authorization is unavailable on this tracker');
  return {
    origin, resource,
    tokenEndpoint: sameOriginUrl(metadata.token_endpoint, origin, 'token endpoint'),
    revocationEndpoint: metadata.revocation_endpoint === undefined ? undefined : sameOriginUrl(metadata.revocation_endpoint, origin, 'revocation endpoint'),
    deviceAuthorizationEndpoint: sameOriginUrl(metadata.device_authorization_endpoint, origin, 'device authorization endpoint'),
  };
}

function validateToken(payload: unknown, prior?: StoredConnection): StoredConnection {
  const value = payload as Partial<{ access_token: string; token_type: string; expires_in: number; refresh_token: string }>;
  if (typeof value.access_token !== 'string' || value.access_token.length < 20 || value.access_token.length > 2048 ||
      typeof value.token_type !== 'string' || value.token_type.toLowerCase() !== 'bearer' ||
      typeof value.expires_in !== 'number' || !Number.isSafeInteger(value.expires_in) || value.expires_in < 1 || value.expires_in > 86_400) {
    throw cliError('authorization server returned an invalid access token');
  }
  const refreshToken = value.refresh_token ?? prior?.refreshToken;
  if (typeof refreshToken !== 'string' || refreshToken.length < 20 || refreshToken.length > 2048) throw cliError('authorization server did not issue refresh access');
  return {
    connectionId: prior?.connectionId ?? randomUUID(), origin: prior?.origin ?? '', resource: prior?.resource ?? '', scopes: prior?.scopes ?? [],
    accessToken: value.access_token, accessExpiresAt: Date.now() + value.expires_in * 1000, refreshToken,
  };
}

async function deviceConnection(endpoints: OAuthEndpoints, scopes: string[]) {
  const device = await requestJson(endpoints.deviceAuthorizationEndpoint, {
    method: 'POST', headers: { Accept: 'application/json', 'Content-Type': 'application/x-www-form-urlencoded' },
    body: form({ client_id: CLIENT_ID, resource: endpoints.resource, scope: [...scopes, 'offline_access'].join(' ') }),
  }, 'device authorization');
  if (typeof device.device_code !== 'string' || device.device_code.length < 20 || device.device_code.length > 2048 ||
      typeof device.user_code !== 'string' || !/^[A-Za-z0-9-]{4,64}$/.test(device.user_code) || typeof device.verification_uri !== 'string' ||
      typeof device.expires_in !== 'number' || !Number.isSafeInteger(device.expires_in) || device.expires_in < 30 || device.expires_in > 1800) throw cliError('device authorization response is invalid');
  const verification = sameOriginUrl(device.verification_uri, endpoints.origin, 'verification URL');
  process.stderr.write(`\nOpen this URL on any device: ${verification}\nEnter this code: ${device.user_code}\n`);
  let interval = typeof device.interval === 'number' && Number.isSafeInteger(device.interval) && device.interval >= 1 && device.interval <= 60
    ? device.interval : 5;
  for (let expiresAt = Date.now() + device.expires_in * 1000; Date.now() < expiresAt;) {
    await new Promise(resolve => setTimeout(resolve, interval * 1000));
    const { response, body } = await requestToken(endpoints.tokenEndpoint, {
      grant_type: 'urn:ietf:params:oauth:grant-type:device_code', device_code: device.device_code, client_id: CLIENT_ID, resource: endpoints.resource,
    });
    if (response.ok) return { ...validateToken(body), origin: endpoints.origin, resource: endpoints.resource, scopes };
    if (body?.error === 'authorization_pending') continue;
    if (body?.error === 'slow_down') { interval = Math.min(interval + 5, 60); continue; }
    if (body?.error === 'access_denied') throw cliError('the authorization was declined');
    if (body?.error === 'expired_token') break;
    throw cliError(`device authorization failed with HTTP ${response.status}`);
  }
  throw cliError('the authorization code expired');
}

export async function hasCliProfile(base: string, profile: string) {
  const origin = normalOrigin(base);
  return Boolean(await readState(connectionKey(origin, profileName(profile)), origin));
}

function appendPending(connections: StoredConnection[], connection: StoredConnection) {
  return connections.some(item => item.connectionId === connection.connectionId) ? connections : [...connections, connection];
}

async function retryPending(endpoints: OAuthEndpoints, state: ProfileState): Promise<ProfileState> {
  const remaining: StoredConnection[] = [];
  for (const connection of state.pendingRevocations ?? []) {
    if (!await revokeRemote(endpoints, connection)) remaining.push(connection);
  }
  if (remaining.length) return { ...state, pendingRevocations: remaining };
  const { pendingRevocations: _discard, ...settled } = state;
  if (settled.disabled) delete settled.connection;
  return settled;
}

async function revokeRemote(endpoints: OAuthEndpoints, connection: StoredConnection) {
  if (!endpoints.revocationEndpoint) return false;
  try {
    const { response } = await requestToken(endpoints.revocationEndpoint, {
      client_id: CLIENT_ID, token: connection.refreshToken, token_type_hint: 'refresh_token',
    });
    return response.ok;
  } catch {
    return false;
  }
}

export async function loginCli(base: string, profile: string, requestedScopes: readonly string[]) {
  const endpoints = await discover(base);
  const scopes = [...new Set(requestedScopes)];
  if (!scopes.length || scopes.some(scope => !/^[a-z][a-z0-9._-]{1,63}$/.test(scope))) {
    throw cliError('requested permissions are invalid');
  }
  const key = connectionKey(endpoints.origin, profileName(profile));
  const release = await acquireLock(key);
  try {
    // Holding the simple lock across the device flow prevents a newly granted
    // connection from racing another local profile operation.
    let previous = await readState(key, endpoints.origin);
    if (previous?.pendingRevocations?.length) {
      previous = await retryPending(endpoints, previous);
      await saveState(key, previous);
    }
    const connection = await deviceConnection(endpoints, scopes);
    const next: ProfileState = {
      connection,
      pendingRevocations: previous?.connection && !previous.disabled
        ? appendPending(previous.pendingRevocations ?? [], previous.connection)
        : previous?.pendingRevocations,
    };
    try {
      await saveState(key, next);
    } catch (error) {
      if (!await revokeRemote(endpoints, connection)) {
        process.stderr.write('New authorization could not be stored or revoked. See the Upload CLI guide for recovery through Connected applications.\n');
      }
      throw error;
    }
    const settled = await retryPending(endpoints, next);
    await saveState(key, settled);
    if (settled.pendingRevocations?.length) {
      process.stderr.write('New authorization is active. Run auth login again with the same profile to retry pending revocations. If the connection limit blocks the login, run auth logout for that profile first. This disables its current connection. Restart its jobs after authorizing again.\n');
    }
  } finally {
    await release();
  }
}

function changedConnection() {
  return cliError('the saved OAuth connection changed during this CLI run. Start a new CLI run to use the replacement login');
}

async function refresh(endpoints: OAuthEndpoints, key: string, expectedId: string) {
  const release = await acquireLock(key, REFRESH_WAIT_MS);
  try {
    const state = await readState(key, endpoints.origin);
    if (!state?.connection || state.disabled || state.connection.connectionId !== expectedId) throw changedConnection();
    if (state.connection.reauthRequired) throw cliError('authorization requires auth login before this profile can be used');
    if (state.connection.accessExpiresAt > Date.now() + REFRESH_EARLY_MS) return state.connection;
    await saveState(key, { ...state, connection: { ...state.connection, reauthRequired: true } });
    const { response, body } = await requestToken(endpoints.tokenEndpoint, {
      grant_type: 'refresh_token', client_id: CLIENT_ID, refresh_token: state.connection.refreshToken, resource: endpoints.resource,
    });
    if (!response.ok) {
      if (response.status === 429) await saveState(key, state);
      throw cliError(`token refresh returned HTTP ${response.status}`);
    }
    const latest = await readState(key, endpoints.origin);
    if (!latest?.connection || latest.disabled || latest.connection.connectionId !== expectedId) throw changedConnection();
    const connection = { ...validateToken(body, latest.connection), origin: endpoints.origin, resource: endpoints.resource, scopes: latest.connection.scopes };
    await saveState(key, { ...latest, connection });
    return connection;
  } finally {
    await release();
  }
}

export async function openCliSession(base: string, profile: string): Promise<CliSession | null> {
  const origin = normalOrigin(base);
  const key = connectionKey(origin, profileName(profile));
  const initial = await readAfterRefresh(key, origin);
  if (!initial?.connection || initial.disabled || initial.connection.reauthRequired) return null;
  const { connectionId } = initial.connection;
  return {
    async request(path: string, init: RequestInit = {}) {
      const state = await readAfterRefresh(key, origin);
      if (!state?.connection || state.disabled || state.connection.reauthRequired || state.connection.connectionId !== connectionId) {
        if (state?.connection?.reauthRequired && state.connection.connectionId === connectionId) {
          throw cliError('authorization requires auth login before this profile can be used');
        }
        throw changedConnection();
      }
      const connection = state.connection.accessExpiresAt <= Date.now() + REFRESH_EARLY_MS
        ? await refresh(await discover(base), key, connectionId)
        : state.connection;
      const target = new URL(path, origin);
      if (target.origin !== origin || (target.pathname !== REST_PATH && !target.pathname.startsWith(`${REST_PATH}/`))) {
        throw cliError('the upload CLI can only call the REST API on its connected tracker');
      }
      const headers = new Headers(init.headers);
      headers.set('Authorization', `Bearer ${connection.accessToken}`);
      headers.set('Accept', 'application/json');
      try {
        return await fetch(target, { ...init, headers, redirect: 'error', signal: init.signal ?? AbortSignal.timeout(120_000) });
      } catch {
        throw cliError('REST API is unreachable');
      }
    },
  };
}

export async function logoutCli(base: string, profile: string) {
  const origin = normalOrigin(base);
  const key = connectionKey(origin, profileName(profile));
  const release = await acquireLock(key);
  try {
    const state = await readState(key, origin);
    if (!state) return;
    const pending = state.connection
      ? appendPending(state.pendingRevocations ?? [], state.connection)
      : state.pendingRevocations ?? [];
    const disabled: ProfileState = { disabled: true, ...(pending.length && { pendingRevocations: pending }) };
    await saveState(key, disabled);
    if (!pending.length) return;
    const endpoints = await discover(base).catch(() => undefined);
    const settled = endpoints ? await retryPending(endpoints, disabled) : disabled;
    await saveState(key, settled);
    if (settled.pendingRevocations?.length) {
      process.stderr.write('Local authorization is disabled. Run auth logout again with the same profile to retry revocation.\n');
    }
  } finally {
    await release();
  }
}

export const __oauth = { normalOrigin, connectionKey, connectionPath, lockPath, validateToken };
