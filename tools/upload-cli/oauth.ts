import { createHash, randomUUID } from 'node:crypto';
import { mkdir, open, readFile, readdir, rename, stat, unlink, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { CLI_IMPORT_CLIENT_ID } from '../../shared/utils/mcp';

const CLIENT_ID = CLI_IMPORT_CLIENT_ID;
const REST_PATH = '/api/v1';
const RESOURCE_METADATA_PATH = '/.well-known/oauth-protected-resource/api/v1';
const REFRESH_EARLY_MS = 60_000;
const LOCK_WAIT_MS = 100;
const LOCK_WAIT_ATTEMPTS = 100;
const LOCK_STALE_MS = 120_000;
const CONNECTION_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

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
  refreshId?: string;
  reauthRequired?: boolean;
};

type RefreshLock = {
  generation: number;
  assertOwned(): Promise<void>;
  release(): Promise<void>;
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

/** The stable profile pointer, kept for compatibility with existing CLI files. */
function connectionPath(key: string) { return join(configDirectory(), `oauth-${key}.json`); }

function connectionProfileGenerationPath(key: string, generation: number) {
  return join(configDirectory(), `oauth-${key}.${generation}.profile.json`);
}

function connectionStatePath(key: string, connectionId: string) {
  return join(configDirectory(), `oauth-${key}-${connectionId}.json`);
}

function connectionStateGenerationPath(key: string, connectionId: string, generation: number) {
  return join(configDirectory(), `oauth-${key}-${connectionId}.${generation}.json`);
}

function revokedConnectionPath(key: string, connectionId: string) {
  return join(configDirectory(), `oauth-${key}-${connectionId}.revoked`);
}

function lockPath(key: string) { return join(configDirectory(), `.refresh-${key}.lock`); }

function lockSlotPath(key: string, generation: number) {
  return join(configDirectory(), `.refresh-${key}.${generation}.lock`);
}

function connectionKey(origin: string, profile: string) {
  return createHash('sha256').update(origin + '\n' + profile).digest('hex');
}

async function ensureDirectory() {
  await mkdir(configDirectory(), { recursive: true, mode: 0o700 });
}

type StoredProfile = {
  connectionId: string;
  retireConnectionIds?: string[];
};

function validProfile(value: unknown): value is StoredProfile {
  const profile = value as Partial<StoredProfile>;
  return Boolean(profile) && typeof profile === 'object' && typeof profile.connectionId === 'string' &&
    CONNECTION_ID.test(profile.connectionId) &&
    (profile.retireConnectionIds === undefined || Array.isArray(profile.retireConnectionIds) &&
      new Set(profile.retireConnectionIds).size === profile.retireConnectionIds.length &&
      profile.retireConnectionIds.every(id => typeof id === 'string' &&
        CONNECTION_ID.test(id)));
}

async function readStoredJson(path: string) {
  return JSON.parse(await readFile(path, 'utf8')) as unknown;
}

async function connectionProfileGenerationPaths(key: string) {
  const prefix = `oauth-${key}.`;
  const names = await readdir(configDirectory()).catch(error => {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return [] as string[];
    throw error;
  });
  return names.flatMap(name => {
    const suffix = name.startsWith(prefix) ? name.slice(prefix.length) : '';
    if (!/^\d+\.profile\.json$/.test(suffix)) return [];
    const generation = Number(suffix.slice(0, -'.profile.json'.length));
    if (!Number.isSafeInteger(generation) || generation < 1) return [];
    return [{ generation, path: join(configDirectory(), name) }];
  }).sort((left, right) => right.generation - left.generation);
}

async function readActiveProfile(key: string) {
  return readVersionedJson(() => connectionProfileGenerationPaths(key), connectionPath(key));
}

async function pruneOlderProfilePointers(key: string, generation: number) {
  const versions = await connectionProfileGenerationPaths(key);
  await Promise.all(versions.filter(version => version.generation < generation).map(version =>
    unlink(version.path).catch(error => {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
    })
  ));
}

async function connectionStateGenerationPaths(key: string, connectionId: string) {
  const prefix = `oauth-${key}-${connectionId}.`;
  const names = await readdir(configDirectory()).catch(error => {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return [] as string[];
    throw error;
  });
  return names.flatMap(name => {
    const suffix = name.startsWith(prefix) ? name.slice(prefix.length) : '';
    if (!/^\d+\.json$/.test(suffix)) return [];
    const generation = Number(suffix.slice(0, -'.json'.length));
    if (!Number.isSafeInteger(generation) || generation < 1) return [];
    return [{ generation, path: join(configDirectory(), name) }];
  }).sort((left, right) => right.generation - left.generation);
}

async function storedConnectionIds(key: string) {
  const prefix = `oauth-${key}-`;
  const names = await readdir(configDirectory());
  const ids = names.flatMap(name => {
    if (!name.startsWith(prefix)) return [];
    const match = /^([^.]+)(?:\.[1-9]\d*)?\.json$/.exec(name.slice(prefix.length));
    return match?.[1] && CONNECTION_ID.test(match[1]) ? [match[1]] : [];
  });
  return [...new Set(ids)];
}

async function readVersionedJson(versions: () => Promise<{ generation: number; path: string }[]>, legacyPath: string) {
  const [version] = await versions();
  try {
    return await readStoredJson(version?.path ?? legacyPath);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
    const [replacement] = await versions();
    if (!replacement || version && replacement.generation < version.generation) throw error;
    return readStoredJson(replacement.path);
  }
}

function readConnectionState(key: string, connectionId: string) {
  return readVersionedJson(() => connectionStateGenerationPaths(key, connectionId), connectionStatePath(key, connectionId));
}

async function pruneOlderConnectionStates(key: string, connectionId: string, generation: number) {
  const versions = await connectionStateGenerationPaths(key, connectionId);
  await Promise.all(versions.filter(version => version.generation < generation).map(version =>
    unlink(version.path).catch(error => {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
    })
  ));
}

async function isRevoked(key: string, connectionId: string) {
  try {
    await readFile(revokedConnectionPath(key, connectionId));
    return true;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return false;
    throw cliError('saved OAuth connection cannot be read');
  }
}

async function activeConnectionId(key: string, origin: string) {
  const profile = await activeProfile(key, origin);
  return profile?.connectionId;
}

async function activeProfile(key: string, origin: string): Promise<StoredProfile | undefined> {
  try {
    const profile = await readActiveProfile(key);
    if (validStored(profile, origin)) {
      return profile.connectionId ? { connectionId: profile.connectionId } : undefined;
    }
    if (validProfile(profile)) return profile;
    throw new Error();
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return undefined;
    throw cliError('saved OAuth connection cannot be read');
  }
}

async function profileUsesInlineState(key: string, origin: string) {
  try {
    return validStored(await readActiveProfile(key), origin);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return false;
    throw cliError('saved OAuth connection cannot be read');
  }
}

async function loadConnection(key: string, origin: string): Promise<StoredConnection | undefined> {
  try {
    const profile = await readActiveProfile(key);
    if (validStored(profile, origin)) return profile;
    if (!validProfile(profile) || await isRevoked(key, profile.connectionId)) return undefined;
    const connection = await readConnectionState(key, profile.connectionId);
    if (!validStored(connection, origin) || connection.connectionId !== profile.connectionId) throw new Error();
    return connection;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return undefined;
    throw cliError('saved OAuth connection cannot be read');
  }
}

async function loadConnectionForLogout(key: string, origin: string): Promise<StoredConnection | undefined> {
  try {
    const profile = await readActiveProfile(key);
    if (validStored(profile, origin)) return profile;
    if (!validProfile(profile)) throw new Error();
    const connection = await readConnectionState(key, profile.connectionId);
    if (!validStored(connection, origin) || connection.connectionId !== profile.connectionId) throw new Error();
    return connection;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return undefined;
    throw cliError('saved OAuth connection cannot be read');
  }
}

async function writeJson(path: string, value: unknown) {
  await ensureDirectory();
  const temporary = `${path}.${process.pid}.${Date.now()}.${randomUUID()}.tmp`;
  try {
    await writeFile(temporary, JSON.stringify(value) + '\n', { mode: 0o600, flag: 'wx' });
    await rename(temporary, path);
  } finally {
    await unlink(temporary).catch(() => {});
  }
}

async function saveConnectionState(key: string, connection: StoredConnection, lock: RefreshLock) {
  if (!connection.connectionId) throw cliError('saved OAuth connection is missing its identifier');
  const legacyPath = connectionStatePath(key, connection.connectionId);
  await writeJson(connectionStateGenerationPath(key, connection.connectionId, lock.generation), connection);
  await unlink(legacyPath).catch(error => {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
  });
}

async function saveProfilePointer(key: string, profile: StoredProfile, lock: RefreshLock) {
  await writeJson(connectionProfileGenerationPath(key, lock.generation), profile);
  await unlink(connectionPath(key)).catch(error => {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
  });
  await pruneOlderProfilePointers(key, lock.generation);
}

async function activateConnection(
  key: string,
  connection: StoredConnection,
  lock: RefreshLock,
  retireConnectionIds: string[] = [],
) {
  if (!connection.connectionId) throw cliError('saved OAuth connection is missing its identifier');
  await saveConnectionState(key, connection, lock);
  await saveProfilePointer(key, { connectionId: connection.connectionId, ...(retireConnectionIds.length && { retireConnectionIds }) }, lock);
}

async function revokeConnectionState(key: string, connectionId: string) {
  await ensureDirectory();
  await writeFile(revokedConnectionPath(key, connectionId), '', { mode: 0o600, flag: 'wx' }).catch(error => {
    if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
  });
}

async function discardConnectionState(key: string, connectionId: string | undefined, strict = false) {
  if (!connectionId) return;
  const paths = [
    connectionStatePath(key, connectionId),
    ...(await connectionStateGenerationPaths(key, connectionId)).map(version => version.path),
  ];
  await Promise.all(paths.map(path => unlink(path).catch(error => {
    if (strict && (error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
  })));
}

async function retirementConnection(key: string, origin: string, connectionId: string) {
  try {
    const connection = await readConnectionState(key, connectionId);
    return validStored(connection, origin) && connection.connectionId === connectionId ? connection : undefined;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return undefined;
    throw cliError('saved OAuth connection cannot be read');
  }
}

async function canRetireConnection(
  key: string,
  origin: string,
  activeConnectionId: string,
  retireConnectionId: string,
) {
  const profile = await activeProfile(key, origin);
  return profile?.connectionId === activeConnectionId &&
    profile.retireConnectionIds?.includes(retireConnectionId) === true;
}

export async function hasCliProfile(base: string, profile: string) {
  const key = connectionKey(normalOrigin(base), profileName(profile));
  try {
    await readActiveProfile(key);
    return true;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return false;
    throw cliError('saved OAuth connection cannot be read');
  }
}

function validStored(value: unknown, origin: string): value is StoredConnection {
  const token = value as Partial<StoredConnection>;
  return Boolean(token) && token.origin === origin && token.resource === origin + REST_PATH &&
    Array.isArray(token.scopes) && token.scopes.every(scope => typeof scope === 'string') &&
    typeof token.accessToken === 'string' && token.accessToken.length >= 20 &&
    typeof token.accessExpiresAt === 'number' && Number.isSafeInteger(token.accessExpiresAt) && token.accessExpiresAt > 0 &&
    (token.refreshToken === undefined || typeof token.refreshToken === 'string') &&
    (token.refreshPendingAt === undefined || (Number.isSafeInteger(token.refreshPendingAt) && token.refreshPendingAt > 0)) &&
    (token.refreshId === undefined || typeof token.refreshId === 'string' &&
      CONNECTION_ID.test(token.refreshId)) &&
    (token.reauthRequired === undefined || typeof token.reauthRequired === 'boolean') &&
    (token.connectionId === undefined || typeof token.connectionId === 'string' &&
      CONNECTION_ID.test(token.connectionId));
}

function lockOwnerRecord(ownerId: string, timestamp: number) {
  return `${ownerId} ${timestamp}\n`;
}

function lockTimestamp(raw: string) {
  const stamp = Number(raw.trim().split(/\s+/)[1]);
  return Number.isSafeInteger(stamp) && stamp >= 0 ? stamp : undefined;
}

async function writeLockRecord(handle: Awaited<ReturnType<typeof open>>, ownerId: string, timestamp: number) {
  await handle.truncate(0);
  await handle.write(lockOwnerRecord(ownerId, timestamp), 0, 'utf8');
}

type LockSlot = { generation: number; path: string; raw: string; lastChange: number };

async function readSlot(path: string) {
  try {
    return await readFile(path, 'utf8');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return undefined;
    throw error;
  }
}

async function generationSlots(key: string): Promise<LockSlot[]> {
  const prefix = `.refresh-${key}.`;
  const names = await readdir(configDirectory()).catch(error => {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return [] as string[];
    throw error;
  });
  const slots = await Promise.all(names.flatMap((name) => {
    const suffix = name.startsWith(prefix) ? name.slice(prefix.length) : '';
    if (!/^\d+\.lock$/.test(suffix)) return [];
    const generation = Number(suffix.slice(0, -'.lock'.length));
    if (!Number.isSafeInteger(generation) || generation < 1) return [];
    const path = join(configDirectory(), name);
    return [Promise.all([readSlot(path), stat(path)]).then(([raw, info]) => {
      if (raw === undefined) return undefined;
      return { generation, path, raw, lastChange: lockTimestamp(raw) ?? info.mtimeMs };
    }).catch(error => {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return undefined;
      throw error;
    })];
  }));
  return slots.filter((slot): slot is LockSlot => Boolean(slot)).sort((a, b) => a.generation - b.generation);
}

async function highestGenerationSlot(key: string) {
  const slots = await generationSlots(key);
  return slots.at(-1);
}

async function pruneOlderSlots(key: string, generation: number) {
  const slots = await generationSlots(key);
  await Promise.all(slots.filter(slot => slot.generation < generation).map(async (slot) => {
    try {
      await unlink(slot.path);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
    }
  }));
}

function ownedLock(handle: Awaited<ReturnType<typeof open>>, key: string, generation: number, path: string, ownerId: string): RefreshLock {
  return {
    generation,
    async assertOwned() {
      const highest = await highestGenerationSlot(key);
      const current = highest && await readSlot(highest.path);
      if (!highest || highest.generation !== generation || highest.path !== path || !current?.startsWith(ownerId + ' ')) {
        throw cliError('another upload process replaced this OAuth connection lock');
      }
    },
    async release() {
      try {
        await writeLockRecord(handle, ownerId, 0);
      } finally {
        await handle.close().catch(() => {});
      }
    },
  };
}

async function acquireGenerationSlot(key: string, generation: number) {
  const ownerId = randomUUID();
  const path = lockSlotPath(key, generation);
  const handle = await open(path, 'wx', 0o600);
  try {
    await writeLockRecord(handle, ownerId, Date.now());
    await pruneOlderSlots(key, generation);
    const owned = ownedLock(handle, key, generation, path, ownerId);
    await owned.assertOwned();
    return owned;
  } catch (error) {
    await handle.close().catch(() => {});
    throw error;
  }
}

async function legacyLockIsFresh(key: string) {
  const legacy = lockPath(key);
  try {
    const raw = await readFile(legacy, 'utf8');
    const lastChange = lockTimestamp(raw) ?? (await stat(legacy)).mtimeMs;
    return Date.now() - lastChange <= LOCK_STALE_MS;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return false;
    throw error;
  }
}

async function acquireRefreshLock(key: string): Promise<RefreshLock> {
  await ensureDirectory();
  for (let attempt = 0; attempt < LOCK_WAIT_ATTEMPTS; attempt++) {
    const highest = await highestGenerationSlot(key);
    if (highest) {
      if (Date.now() - highest.lastChange <= LOCK_STALE_MS) {
        await new Promise(resolve => setTimeout(resolve, LOCK_WAIT_MS));
        continue;
      }
      try {
        return await acquireGenerationSlot(key, highest.generation + 1);
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw cliError('cannot coordinate OAuth token refresh');
        continue;
      }
    }
    if (await legacyLockIsFresh(key)) {
      await new Promise(resolve => setTimeout(resolve, LOCK_WAIT_MS));
      continue;
    }
    // A delayed contender may have created a generation after our first scan.
    if (await highestGenerationSlot(key)) continue;
    try {
      return await acquireGenerationSlot(key, 1);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw cliError('cannot coordinate OAuth token refresh');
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

async function pendingRefreshConnection(
  key: string, origin: string, connectionId: string | undefined, refreshId: string,
) {
  if (!connectionId || await activeConnectionId(key, origin) !== connectionId || await isRevoked(key, connectionId)) {
    throw changedConnection();
  }
  const current = await loadConnection(key, origin);
  if (!current || current.connectionId !== connectionId || current.refreshId !== refreshId) {
    throw changedConnection();
  }
  return current;
}

async function stableConnection(key: string, origin: string) {
  const saved = await loadConnection(key, origin);
  if (!saved || !requiresReauthentication(saved)) return saved;
  const lock = await acquireRefreshLock(key);
  try {
    await lock.assertOwned();
    const latest = await loadConnection(key, origin);
    if (!latest) return undefined;
    if (requiresReauthentication(latest)) {
      throw cliError('authorization requires auth login before this profile can be used');
    }
    return latest;
  } finally {
    await lock.release();
  }
}

async function identifiedConnection(key: string, origin: string) {
  const stable = await stableConnection(key, origin);
  if (!stable || (stable.connectionId && !await profileUsesInlineState(key, origin))) return stable;
  const lock = await acquireRefreshLock(key);
  try {
    await lock.assertOwned();
    const current = await loadConnection(key, origin);
    if (!current) return undefined;
    if (requiresReauthentication(current)) {
      throw cliError('authorization requires auth login before this profile can be used');
    }
    const identified = { ...current, connectionId: current.connectionId ?? randomUUID() };
    await lock.assertOwned();
    await activateConnection(key, identified, lock);
    return identified;
  } finally {
    await lock.release();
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

async function revokeRemote(endpoints: OAuthEndpoints, connection: StoredConnection) {
  if (!endpoints.revocationEndpoint) return false;
  const result = await requestToken(endpoints.revocationEndpoint, {
    client_id: CLIENT_ID,
    token: connection.refreshToken ?? connection.accessToken,
    token_type_hint: connection.refreshToken ? 'refresh_token' : 'access_token',
  }).catch(() => undefined);
  return Boolean(result?.response.ok);
}

async function discardUnattachedLogin(
  endpoints: OAuthEndpoints, key: string, connection: StoredConnection & { connectionId: string },
) {
  // The new connection has not been published. Retain its exact grant for
  // a later login/logout if this attempt cannot confirm revocation.
  const path = connectionStatePath(key, connection.connectionId);
  const saved = await writeJson(path, connection).then(() => true, () => false);
  if (await revokeRemote(endpoints, connection)) {
    await discardConnectionState(key, connection.connectionId).catch(() => {});
  } else {
    process.stderr.write(saved
      ? 'New authorization could not be revoked. Run auth login or auth logout again with the same profile to retry.\n'
      : 'New authorization could not be saved or revoked. Review Upload CLI grants in Connected applications.\n');
  }
}

async function settleRetirements(
  endpoints: OAuthEndpoints,
  key: string,
  origin: string,
  lock: RefreshLock,
  activeConnectionId: string,
) {
  const active = await activeProfile(key, origin);
  if (!active || active.connectionId !== activeConnectionId) throw changedConnection();
  let unresolved = [...(active.retireConnectionIds ?? [])];
  for (const retireConnectionId of [...unresolved]) {
    const previous = await retirementConnection(key, origin, retireConnectionId);
    if (!previous) continue;
    if (!await canRetireConnection(key, origin, activeConnectionId, retireConnectionId)) {
      throw changedConnection();
    }
    await lock.assertOwned();
    const confirmed = await revokeRemote(endpoints, previous);
    await lock.assertOwned();
    if (!await canRetireConnection(key, origin, activeConnectionId, retireConnectionId)) {
      throw changedConnection();
    }
    if (confirmed) {
      unresolved = unresolved.filter(id => id !== retireConnectionId);
      await saveProfilePointer(key, {
        connectionId: activeConnectionId,
        ...(unresolved.length && { retireConnectionIds: unresolved }),
      }, lock);
      await discardConnectionState(key, retireConnectionId, true);
    }
  }
  return unresolved;
}

async function retireReplacedRefresh(
  endpoints: OAuthEndpoints,
  key: string,
  connectionId: string | undefined,
  body: Record<string, unknown> | null,
  fallback: StoredConnection,
) {
  if (!connectionId || typeof body?.refresh_token !== 'string') return;
  // A successful refresh can invalidate the old refresh token even though a
  // newer login won the profile. Keep the replacement token in an inactive
  // connection until the provider confirms its revocation.
  const lock = await acquireRefreshLock(key);
  try {
    await lock.assertOwned();
    const profile = await activeProfile(key, endpoints.origin);
    if (!profile || (profile.connectionId === connectionId && !await isRevoked(key, connectionId))) return;
    const previous = await retirementConnection(key, endpoints.origin, connectionId) ?? fallback;
    const retired = {
      ...previous,
      connectionId,
      refreshToken: body.refresh_token,
      refreshPendingAt: undefined,
      refreshId: undefined,
      reauthRequired: true,
    };
    const retireConnectionIds = [...new Set([...(profile.retireConnectionIds ?? []), connectionId])];
    await saveConnectionState(key, retired, lock);
    await saveProfilePointer(key, { connectionId: profile.connectionId, retireConnectionIds }, lock);

    await lock.assertOwned();
    const confirmed = await revokeRemote(endpoints, retired);
    await lock.assertOwned();
    if (!await canRetireConnection(key, endpoints.origin, profile.connectionId, connectionId)) {
      throw changedConnection();
    }
    if (!confirmed) return;

    await saveProfilePointer(key, {
      connectionId: profile.connectionId,
      retireConnectionIds: retireConnectionIds.filter(id => id !== connectionId),
    }, lock);
    await discardConnectionState(key, connectionId, true);
  } finally {
    await lock.release();
  }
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
  const connection = {
    ...token,
    origin: endpoints.origin,
    resource: endpoints.resource,
    scopes: requestedScopes.filter(scope => scope !== 'offline_access'),
    connectionId: randomUUID(),
  };
  const key = connectionKey(endpoints.origin, cleanProfile);
  let lock: RefreshLock | undefined;
  let attached = false;
  try {
    lock = await acquireRefreshLock(key);
    await lock.assertOwned();
    // An interruption before the pointer write leaves an inactive state
    // file that the next login or logout can find and revoke.
    await saveConnectionState(key, connection, lock);
    const priorProfile = await activeProfile(key, endpoints.origin);
    const previous = await loadConnectionForLogout(key, endpoints.origin);
    if (previous && !previous.connectionId) {
      await lock.assertOwned();
      await saveConnectionState(key, { ...previous, connectionId: randomUUID() }, lock);
    }
    const retireConnectionIds = [...new Set([
      ...(priorProfile?.retireConnectionIds ?? []),
      ...await storedConnectionIds(key),
    ])].filter(id => id !== connection.connectionId);
    await lock.assertOwned();
    await saveProfilePointer(key, {
      connectionId: connection.connectionId,
      ...(retireConnectionIds.length && { retireConnectionIds }),
    }, lock);
    attached = await activeConnectionId(key, endpoints.origin) === connection.connectionId;
    if (!attached) throw changedConnection();
    const unresolved = await settleRetirements(endpoints, key, endpoints.origin, lock, connection.connectionId);
    if (unresolved.length) {
      process.stderr.write('New authorization is active. Run auth login again with the same profile to retry pending revocations.\n');
    }
  } catch (error) {
    // Publishing the pointer can succeed before pruning obsolete files fails.
    // In that case the new grant is attached and should stay usable.
    if (!attached) {
      const current = await activeProfile(key, endpoints.origin).catch(() => undefined);
      if (current?.connectionId !== connection.connectionId && !current?.retireConnectionIds?.includes(connection.connectionId)) {
        await discardUnattachedLogin(endpoints, key, connection);
      }
    }
    throw error;
  } finally {
    await lock?.release();
  }
}

async function refresh(endpoints: OAuthEndpoints, profile: string, existing: StoredConnection) {
  if (!existing.refreshToken) throw cliError('authorization expired. Run with auth login to reconnect');
  const key = connectionKey(endpoints.origin, profile);
  const lock = await acquireRefreshLock(key);
  let released = false;
  try {
    await lock.assertOwned();
    const latest = await loadConnection(key, endpoints.origin);
    if (!latest) throw cliError('authorization expired. Run with auth login to reconnect');
    if (latest.connectionId !== existing.connectionId) throw changedConnection();
    if (requiresReauthentication(latest)) {
      throw cliError('the previous token refresh has an unknown outcome. Run with auth login to reconnect');
    }
    if (latest.accessExpiresAt > Date.now() + REFRESH_EARLY_MS) return latest;
    const refreshId = randomUUID();
    await lock.assertOwned();
    await saveConnectionState(key, { ...latest, refreshPendingAt: Date.now(), refreshId }, lock);
    await lock.assertOwned();
    let response: Response;
    let body: Record<string, unknown> | null;
    try {
      ({ response, body } = await requestToken(endpoints.tokenEndpoint, {
        grant_type: 'refresh_token', client_id: CLIENT_ID, refresh_token: latest.refreshToken!, resource: endpoints.resource,
      }));
    } catch {
      throw cliError('token refresh outcome is unknown. Run with auth login to reconnect');
    }
    let current: StoredConnection;
    try {
      // A newer lock owner can leave this same refresh pending. The matching
      // attempt can still settle it in its own generation.
      current = await pendingRefreshConnection(key, endpoints.origin, latest.connectionId, refreshId);
    } catch (error) {
      await lock.release();
      released = true;
      await retireReplacedRefresh(endpoints, key, latest.connectionId, body, latest);
      throw error;
    }
    if (!response.ok) {
      const code = typeof body?.error === 'string' ? body.error : undefined;
      if (code === 'invalid_grant') {
        await saveConnectionState(key, { ...current, refreshPendingAt: undefined, refreshId: undefined, reauthRequired: true }, lock);
        await pruneOlderConnectionStates(key, current.connectionId!, lock.generation);
        throw cliError('authorization expired. Run with auth login to reconnect');
      }
      if (response.status === 429) {
        await saveConnectionState(key, { ...current, refreshPendingAt: undefined, refreshId: undefined }, lock);
        await pruneOlderConnectionStates(key, current.connectionId!, lock.generation);
      } else if (response.status >= 500) {
        // The provider may have consumed the old refresh token before failing.
        // Keep the durable pending marker so a later run cannot replay it.
      } else {
        await saveConnectionState(key, { ...current, refreshPendingAt: undefined, refreshId: undefined, reauthRequired: true }, lock);
        await pruneOlderConnectionStates(key, current.connectionId!, lock.generation);
      }
      throw cliError(`token refresh returned HTTP ${response.status}`);
    }
    const updated = validateToken(body, current);
    updated.origin = endpoints.origin;
    updated.resource = endpoints.resource;
    updated.scopes = current.scopes;
    await saveConnectionState(key, updated, lock);
    await pruneOlderConnectionStates(key, updated.connectionId!, lock.generation);
    if (await activeConnectionId(key, endpoints.origin) !== updated.connectionId ||
        await isRevoked(key, updated.connectionId!)) {
      await lock.release();
      released = true;
      await retireReplacedRefresh(endpoints, key, updated.connectionId, body, updated);
      throw changedConnection();
    }
    return updated;
  } finally {
    if (!released) await lock.release();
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
  const lock = await acquireRefreshLock(key);
  let unresolved: string[] = [];
  try {
    await lock.assertOwned();
    let saved = await loadConnectionForLogout(key, origin);
    if (saved && (!saved.connectionId || await profileUsesInlineState(key, origin))) {
      saved = { ...saved, connectionId: saved.connectionId ?? randomUUID() };
      await lock.assertOwned();
      await activateConnection(key, saved, lock);
    }
    const active = await activeProfile(key, origin);
    if (saved && active?.connectionId !== saved.connectionId) throw changedConnection();
    const retireConnectionIds = [...new Set([
      ...(active?.retireConnectionIds ?? []),
      ...await storedConnectionIds(key),
    ])];
    // With no published profile, an interrupted first login may be the only
    // saved state. Record it as revoked before using it as a retry pointer.
    const connectionId = active?.connectionId ?? retireConnectionIds[0];
    if (connectionId && retireConnectionIds.length) {
      await lock.assertOwned();
      await revokeConnectionState(key, connectionId);
      await saveProfilePointer(key, { connectionId, retireConnectionIds }, lock);
      const endpoints = await discover(base).catch(() => undefined);
      unresolved = endpoints
        ? await settleRetirements(endpoints, key, origin, lock, connectionId)
        : retireConnectionIds;
    }
  } finally {
    await lock.release();
  }
  if (unresolved.length) {
    process.stderr.write('Local authorization is disabled. Server revocation could not be confirmed. Run logout again or revoke it in Connected applications.\n');
  }
}

export const __oauth = {
  normalOrigin, connectionKey, connectionPath, connectionProfileGenerationPath,
  connectionStatePath, connectionStateGenerationPath,
  configDirectory, safeDeviceAuthorization, validateToken,
};
