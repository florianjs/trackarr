import { createHash, randomUUID } from 'node:crypto';
import { mkdir, open, readFile, rename, stat, unlink, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';

const CLIENT_ID = 'trackarr-upload';
const REST_PATH = '/api/v1';
const RESOURCE_METADATA_PATH = '/.well-known/oauth-protected-resource/api/v1';
const REFRESH_EARLY_MS = 60_000;
const LOCK_WAIT_MS = 100;
const LOCK_WAIT_ATTEMPTS = 100;
const LOCK_STALE_MS = 120_000;

export type CliSession = {
  request(path: string, init?: RequestInit): Promise<Response>;
};

type ProtectedResourceMetadata = {
  resource: string;
  authorization_servers: string[];
};

type AuthorizationServerMetadata = {
  issuer: string;
  token_endpoint: string;
  revocation_endpoint?: string;
  device_authorization_endpoint?: string;
  grant_types_supported?: string[];
};

type DeviceAuthorization = {
  device_code: string;
  user_code: string;
  verification_uri: string;
  verification_uri_complete?: string;
  expires_in: number;
  interval?: number;
};

type TokenResponse = {
  access_token: string;
  token_type: string;
  expires_in: number;
  refresh_token?: string;
};

type StoredConnection = {
  /** Stable for a single local login. Refreshes retain it, a new login replaces it. */
  connectionId?: string;
  origin: string;
  resource: string;
  scopes: string[];
  accessToken: string;
  accessExpiresAt: number;
  refreshToken?: string;
  refreshPendingAt?: number;
  reauthRequired?: boolean;
};

type OAuthEndpoints = {
  origin: string;
  resource: string;
  tokenEndpoint: string;
  revocationEndpoint?: string;
  deviceAuthorizationEndpoint: string;
};

function cliError(message: string): Error {
  return new Error(`Trackarr authorization: ${message}`);
}

function configDirectory() {
  return process.env.TRACKARR_CONFIG_DIR ||
    join(process.env.XDG_CONFIG_HOME || join(homedir(), '.config'), 'trackarr-upload');
}

function profileName(value: string) {
  if (!/^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/.test(value)) {
    throw cliError('profile names use 1–64 letters, digits, underscores or hyphens');
  }
  return value;
}

function normalOrigin(value: string) {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw cliError('tracker URL is invalid');
  }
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
  try {
    url = new URL(value);
  } catch {
    throw cliError(`${label} is invalid`);
  }
  if (url.origin !== origin || url.username || url.password || url.hash) {
    throw cliError(`${label} must use the tracker origin`);
  }
  return url.href;
}

async function readJson(response: Response, label: string) {
  if (!response.ok) throw cliError(`${label} returned HTTP ${response.status}`);
  try {
    return await response.json() as unknown;
  } catch {
    throw cliError(`${label} returned invalid JSON`);
  }
}

async function fetchJson(url: string, init: RequestInit, label: string) {
  let response: Response;
  try {
    response = await fetch(url, { ...init, redirect: 'error', signal: AbortSignal.timeout(30_000) });
  } catch {
    throw cliError(`${label} is unreachable`);
  }
  return readJson(response, label);
}

function stringList(value: unknown, label: string) {
  if (!Array.isArray(value) || !value.length || value.some(item => typeof item !== 'string')) {
    throw cliError(`${label} is invalid`);
  }
  return value;
}

async function discover(base: string): Promise<OAuthEndpoints> {
  const origin = normalOrigin(base);
  const resource = origin + REST_PATH;
  const protectedMetadata = await fetchJson(origin + RESOURCE_METADATA_PATH, {
    headers: { Accept: 'application/json' },
  }, 'REST resource metadata') as ProtectedResourceMetadata;
  if (protectedMetadata.resource !== resource) throw cliError('REST resource metadata does not match the tracker URL');
  const issuer = stringList(protectedMetadata.authorization_servers, 'authorization servers')[0]!;
  const issuerUrl = sameOriginUrl(issuer, origin, 'authorization server');
  if (issuerUrl !== origin + '/mcp/oauth') throw cliError('authorization server issuer is not supported by this CLI');
  const metadata = await fetchJson(origin + '/.well-known/oauth-authorization-server/mcp/oauth', {
    headers: { Accept: 'application/json' },
  }, 'authorization server metadata') as AuthorizationServerMetadata;
  if (metadata.issuer !== issuerUrl.replace(/\/$/, '')) throw cliError('authorization server metadata issuer does not match');
  const grants = metadata.grant_types_supported;
  if (grants && (!Array.isArray(grants) || !grants.includes('urn:ietf:params:oauth:grant-type:device_code'))) {
    throw cliError('device authorization is unavailable on this tracker');
  }
  return {
    origin,
    resource,
    tokenEndpoint: sameOriginUrl(metadata.token_endpoint, origin, 'token endpoint'),
    revocationEndpoint: metadata.revocation_endpoint === undefined ? undefined :
      sameOriginUrl(metadata.revocation_endpoint, origin, 'revocation endpoint'),
    deviceAuthorizationEndpoint: sameOriginUrl(metadata.device_authorization_endpoint, origin, 'device authorization endpoint'),
  };
}

function connectionPath(key: string) { return join(configDirectory(), `oauth-${key}.json`); }

function lockPath(key: string) { return join(configDirectory(), `.refresh-${key}.lock`); }

function connectionKey(origin: string, profile: string) {
  return createHash('sha256').update(origin + '\n' + profile).digest('hex');
}

async function ensureDirectory() {
  await mkdir(configDirectory(), { recursive: true, mode: 0o700 });
}

async function loadConnection(key: string, origin: string): Promise<StoredConnection | undefined> {
  try {
    const raw = JSON.parse(await readFile(connectionPath(key), 'utf8')) as unknown;
    if (!validStored(raw, origin)) throw new Error();
    return raw;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return undefined;
    throw cliError('saved OAuth connection cannot be read');
  }
}

async function saveConnection(key: string, connection: StoredConnection) {
  await ensureDirectory();
  const destination = connectionPath(key);
  const temporary = `${destination}.${process.pid}.${Date.now()}.tmp`;
  try {
    await writeFile(temporary, JSON.stringify(connection) + '\n', { mode: 0o600, flag: 'wx' });
    await rename(temporary, destination);
  } finally {
    await unlink(temporary).catch(() => {});
  }
}

async function removeConnection(key: string) {
  await unlink(connectionPath(key)).catch(error => {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
  });
}

function validStored(value: unknown, origin: string): value is StoredConnection {
  const token = value as Partial<StoredConnection>;
  return Boolean(token) && token.origin === origin && token.resource === origin + REST_PATH &&
    Array.isArray(token.scopes) && token.scopes.every(scope => typeof scope === 'string') &&
    typeof token.accessToken === 'string' && token.accessToken.length >= 20 &&
    typeof token.accessExpiresAt === 'number' && Number.isSafeInteger(token.accessExpiresAt) && token.accessExpiresAt > 0 &&
    (token.refreshToken === undefined || typeof token.refreshToken === 'string') &&
    (token.refreshPendingAt === undefined || (Number.isSafeInteger(token.refreshPendingAt) && token.refreshPendingAt > 0)) &&
    (token.reauthRequired === undefined || typeof token.reauthRequired === 'boolean') &&
    (token.connectionId === undefined || typeof token.connectionId === 'string' &&
      /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(token.connectionId));
}

async function acquireRefreshLock(key: string) {
  await ensureDirectory();
  const lock = lockPath(key);
  for (let attempt = 0; attempt < LOCK_WAIT_ATTEMPTS; attempt++) {
    try {
      const handle = await open(lock, 'wx', 0o600);
      await handle.writeFile(`${process.pid} ${Date.now()}\n`);
      await handle.close();
      return async () => { await unlink(lock).catch(() => {}); };
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw cliError('cannot coordinate OAuth token refresh');
      try {
        const raw = await readFile(lock, 'utf8');
        const stamp = Number(raw.trim().split(/\s+/)[1]);
        const lastChange = Number.isFinite(stamp) ? stamp : (await stat(lock)).mtimeMs;
        if (Date.now() - lastChange > LOCK_STALE_MS) await unlink(lock);
      } catch { /* Another process may have released the lock. */ }
      await new Promise(resolve => setTimeout(resolve, LOCK_WAIT_MS));
    }
  }
  throw cliError('another upload process is refreshing this OAuth connection');
}

function validateToken(payload: unknown, prior?: StoredConnection): StoredConnection {
  const token = payload as Partial<TokenResponse>;
  if (typeof token.access_token !== 'string' || token.access_token.length < 20 || token.access_token.length > 2048 ||
      typeof token.token_type !== 'string' || token.token_type.toLowerCase() !== 'bearer' ||
      typeof token.expires_in !== 'number' || !Number.isSafeInteger(token.expires_in) || token.expires_in < 1 || token.expires_in > 86_400) {
    throw cliError('authorization server returned an invalid access token');
  }
  const refreshToken = token.refresh_token ?? prior?.refreshToken;
  if (refreshToken !== undefined && (typeof refreshToken !== 'string' || refreshToken.length < 20 || refreshToken.length > 2048)) {
    throw cliError('authorization server returned an invalid refresh token');
  }
  if (!refreshToken) throw cliError('authorization server did not issue refresh access');
  return {
    connectionId: prior?.connectionId,
    origin: prior?.origin ?? '', resource: prior?.resource ?? '', scopes: prior?.scopes ?? [],
    accessToken: token.access_token, accessExpiresAt: Date.now() + token.expires_in * 1000,
    refreshToken,
  };
}

function requiresReauthentication(connection: StoredConnection) {
  return connection.reauthRequired === true || connection.refreshPendingAt !== undefined;
}

function changedConnection() {
  return cliError('the saved OAuth connection changed during this CLI run. Start a new CLI run to use the replacement login');
}

async function stableConnection(key: string, origin: string) {
  const saved = await loadConnection(key, origin);
  if (!saved || !requiresReauthentication(saved)) return saved;
  const release = await acquireRefreshLock(key);
  try {
    const latest = await loadConnection(key, origin);
    if (!latest) return undefined;
    if (requiresReauthentication(latest)) {
      throw cliError('authorization requires auth login before this profile can be used');
    }
    return latest;
  } finally {
    await release();
  }
}

async function identifiedConnection(key: string, origin: string) {
  const stable = await stableConnection(key, origin);
  if (!stable || stable.connectionId) return stable;
  const release = await acquireRefreshLock(key);
  try {
    const current = await loadConnection(key, origin);
    if (!current) return undefined;
    if (requiresReauthentication(current)) {
      throw cliError('authorization requires auth login before this profile can be used');
    }
    if (current.connectionId) return current;
    const identified = { ...current, connectionId: randomUUID() };
    await saveConnection(key, identified);
    return identified;
  } finally {
    await release();
  }
}

function form(values: Record<string, string>) {
  return new URLSearchParams(values).toString();
}

async function requestToken(endpoint: string, values: Record<string, string>) {
  let response: Response;
  try {
    response = await fetch(endpoint, {
      method: 'POST', redirect: 'error', signal: AbortSignal.timeout(30_000),
      headers: { Accept: 'application/json', 'Content-Type': 'application/x-www-form-urlencoded' },
      body: form(values),
    });
  } catch {
    throw cliError('token endpoint is unreachable');
  }
  const body = await response.json().catch(() => null) as Record<string, unknown> | null;
  return { response, body };
}

function safeDeviceAuthorization(value: unknown, endpoints: OAuthEndpoints) {
  const grant = value as Partial<DeviceAuthorization>;
  if (typeof grant.device_code !== 'string' || grant.device_code.length < 20 || grant.device_code.length > 2048 ||
      typeof grant.user_code !== 'string' || !/^[A-Za-z0-9-]{4,64}$/.test(grant.user_code) ||
      typeof grant.expires_in !== 'number' || !Number.isSafeInteger(grant.expires_in) || grant.expires_in < 30 || grant.expires_in > 1800 ||
      (grant.interval !== undefined && (!Number.isSafeInteger(grant.interval) || grant.interval < 1 || grant.interval > 60))) {
    throw cliError('device authorization response is invalid');
  }
  const verification = sameOriginUrl(grant.verification_uri, endpoints.origin, 'verification URL');
  return { deviceCode: grant.device_code, userCode: grant.user_code, verification, expiresIn: grant.expires_in, interval: grant.interval ?? 5 };
}

async function pollDeviceToken(endpoints: OAuthEndpoints, deviceCode: string, interval: number, expiresAt: number) {
  let delay = interval;
  while (Date.now() < expiresAt) {
    await new Promise(resolve => setTimeout(resolve, delay * 1000));
    const { response, body } = await requestToken(endpoints.tokenEndpoint, {
      grant_type: 'urn:ietf:params:oauth:grant-type:device_code', device_code: deviceCode, client_id: CLIENT_ID,
      resource: endpoints.resource,
    });
    if (response.ok) return body;
    const code = typeof body?.error === 'string' ? body.error : '';
    if (code === 'authorization_pending') continue;
    if (code === 'slow_down') { delay = Math.min(delay + 5, 60); continue; }
    if (code === 'access_denied') throw cliError('the authorization was declined');
    if (code === 'expired_token') throw cliError('the authorization code expired');
    throw cliError(`device authorization failed with HTTP ${response.status}`);
  }
  throw cliError('the authorization code expired');
}

export async function loginCli(base: string, profile: string, scopes: readonly string[]) {
  const endpoints = await discover(base);
  const cleanProfile = profileName(profile);
  const requestedScopes = [...new Set([...scopes, 'offline_access'])];
  if (!requestedScopes.length || requestedScopes.some(scope => !/^[a-z][a-z0-9._-]{1,63}$/.test(scope))) {
    throw cliError('requested permissions are invalid');
  }
  const device = await fetchJson(endpoints.deviceAuthorizationEndpoint, {
    method: 'POST', headers: { Accept: 'application/json', 'Content-Type': 'application/x-www-form-urlencoded' },
    body: form({ client_id: CLIENT_ID, resource: endpoints.resource, scope: requestedScopes.join(' ') }),
  }, 'device authorization');
  const pending = safeDeviceAuthorization(device, endpoints);
  process.stderr.write(`\nOpen this URL on any device: ${pending.verification}\nEnter this code: ${pending.userCode}\n`);
  const token = validateToken(await pollDeviceToken(endpoints, pending.deviceCode, pending.interval, Date.now() + pending.expiresIn * 1000));
  token.origin = endpoints.origin;
  token.resource = endpoints.resource;
  token.scopes = requestedScopes.filter(scope => scope !== 'offline_access');
  const key = connectionKey(endpoints.origin, cleanProfile);
  const release = await acquireRefreshLock(key);
  try {
    const previous = await loadConnection(key, endpoints.origin);
    await saveConnection(key, { ...token, connectionId: randomUUID() });
    if (previous?.refreshToken && endpoints.revocationEndpoint) {
      await requestToken(endpoints.revocationEndpoint, {
        client_id: CLIENT_ID, token: previous.refreshToken, token_type_hint: 'refresh_token',
      }).catch(() => undefined);
    }
  } finally {
    await release();
  }
}

async function refresh(endpoints: OAuthEndpoints, profile: string, existing: StoredConnection) {
  if (!existing.refreshToken) throw cliError('authorization expired. Run with auth login to reconnect');
  const key = connectionKey(endpoints.origin, profile);
  const release = await acquireRefreshLock(key);
  try {
    const latest = await loadConnection(key, endpoints.origin);
    if (!latest) throw cliError('authorization expired. Run with auth login to reconnect');
    if (latest.connectionId !== existing.connectionId) throw changedConnection();
    if (requiresReauthentication(latest)) {
      throw cliError('the previous token refresh has an unknown outcome. Run with auth login to reconnect');
    }
    if (latest.accessExpiresAt > Date.now() + REFRESH_EARLY_MS) return latest;
    await saveConnection(key, { ...latest, refreshPendingAt: Date.now() });
    let response: Response;
    let body: Record<string, unknown> | null;
    try {
      ({ response, body } = await requestToken(endpoints.tokenEndpoint, {
        grant_type: 'refresh_token', client_id: CLIENT_ID, refresh_token: latest.refreshToken!, resource: endpoints.resource,
      }));
    } catch {
      throw cliError('token refresh outcome is unknown. Run with auth login to reconnect');
    }
    if (!response.ok) {
      const code = typeof body?.error === 'string' ? body.error : undefined;
      if (code === 'invalid_grant') {
        await saveConnection(key, { ...latest, reauthRequired: true });
        throw cliError('authorization expired. Run with auth login to reconnect');
      }
      if (response.status === 429 || response.status >= 500) {
        await saveConnection(key, latest);
      } else {
        await saveConnection(key, { ...latest, reauthRequired: true });
      }
      throw cliError(`token refresh returned HTTP ${response.status}`);
    }
    const updated = validateToken(body, latest);
    updated.origin = endpoints.origin;
    updated.resource = endpoints.resource;
    updated.scopes = latest.scopes;
    await saveConnection(key, updated);
    return updated;
  } finally {
    await release();
  }
}

export async function openCliSession(base: string, profile: string): Promise<CliSession | null> {
  const origin = normalOrigin(base);
  const cleanProfile = profileName(profile);
  const key = connectionKey(origin, cleanProfile);
  const saved = await identifiedConnection(key, origin);
  if (!saved?.connectionId) return null;
  const { connectionId } = saved;
  return {
    async request(path: string, init: RequestInit = {}) {
      const saved = await stableConnection(key, origin);
      if (!saved) throw cliError('authorization expired. Run with auth login to reconnect');
      if (saved.connectionId !== connectionId) throw changedConnection();
      const shouldRefresh = saved.accessExpiresAt <= Date.now() + REFRESH_EARLY_MS;
      const token = shouldRefresh ? await refresh(await discover(base), cleanProfile, saved) : saved;
      if (token.connectionId !== connectionId) throw changedConnection();
      const target = new URL(path, origin);
      if (target.origin !== origin ||
          (target.pathname !== REST_PATH && !target.pathname.startsWith(`${REST_PATH}/`))) {
        throw cliError('the upload CLI can only call the REST API on its connected tracker');
      }
      const headers = new Headers(init.headers);
      headers.set('Authorization', `Bearer ${token.accessToken}`);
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
  const cleanProfile = profileName(profile);
  const key = connectionKey(origin, cleanProfile);
  const release = await acquireRefreshLock(key);
  let saved: StoredConnection | undefined;
  try {
    saved = await loadConnection(key, origin);
    await removeConnection(key);
  } finally {
    await release();
  }
  if (!saved) return;
  const endpoints = await discover(base).catch(() => undefined);
  if (endpoints?.revocationEndpoint) {
    const result = await requestToken(endpoints.revocationEndpoint, {
      client_id: CLIENT_ID, token: saved.refreshToken ?? saved.accessToken,
      token_type_hint: saved.refreshToken ? 'refresh_token' : 'access_token',
    }).catch(() => undefined);
    if (!result?.response.ok) {
      process.stderr.write('Local authorization was deleted. Server revocation could not be confirmed.\n');
    }
  } else {
    process.stderr.write('Local authorization was deleted. Server revocation could not be confirmed.\n');
  }
}

export const __oauth = { normalOrigin, connectionKey, configDirectory, safeDeviceAuthorization, validateToken };
