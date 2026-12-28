import { SeedRequestError, type SeedRestClient } from '../../shared/utils/release/seedClient';
import type { SeedCategory } from '../../shared/utils/release/seedDraft';
import { hasCliProfile, openCliSession } from './oauth';

type ImportCapability = 'match' | 'download' | 'metadata' | 'publish';

export interface ImportConfig {
  siteName: string;
  announceUrl: string;
  source: string;
  importPerMinute: number;
  categories: SeedCategory[];
  tmdbEnabled: boolean;
  tags: { id: string; name: string }[];
  capabilities?: Record<ImportCapability, boolean>;
}

export interface ImportConnection {
  base: string;
  rest?: SeedRestClient;
  key?: string;
}

export function trackerOrigin(value: string) {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new Error('Tracker address missing or invalid. Use --url https://tracker.example');
  }
  if (!['https:', 'http:'].includes(url.protocol) || url.href !== url.origin + '/') {
    throw new Error('Use a tracker origin without a path, query or login');
  }
  return url.origin;
}

export function sameTrackerOrigin(left: string, right: string) {
  try {
    return trackerOrigin(left) === trackerOrigin(right);
  } catch {
    return false;
  }
}

export async function connectImport(
  base: string,
  profile: string,
  key?: string,
  savedKey?: string,
): Promise<ImportConnection> {
  const legacy = (credential: string): ImportConnection => {
    if (!/^tk_[a-f0-9]{40}$/i.test(credential)) throw new Error('Invalid legacy import key');
    return { base, key: credential };
  };
  if (key !== undefined) return legacy(key);
  // Existing plain-HTTP import setups cannot use OAuth on a remote origin.
  const url = new URL(base);
  if (savedKey && url.protocol === 'http:' && !['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname)) return legacy(savedKey);
  const rest = await openCliSession(base, profile);
  if (rest) return { base, rest };
  if (savedKey && !await hasCliProfile(base, profile)) return legacy(savedKey);
  throw new Error('Authorize this profile first: node trackarr-upload.mjs auth login --url ' + base +
    (profile === 'default' ? '' : ' --profile ' + profile));
}

async function request(connection: ImportConnection, path: string, init: RequestInit = {}) {
  const headers = new Headers(init.headers);
  headers.set('Accept', 'application/json');
  const options = { ...init, headers, signal: AbortSignal.timeout(120_000), redirect: 'error' as const };
  if (connection.rest) return connection.rest.request(path, options);
  headers.set('Authorization', 'Bearer ' + connection.key);
  return fetch(connection.base + path, options);
}

export async function importConfig(connection: ImportConnection): Promise<ImportConfig> {
  const path = connection.rest ? '/api/v1/import/config' : '/api/upload-assistant/config';
  const response = await request(connection, path);
  if (!response.ok) {
    await response.body?.cancel();
    if (response.status === 401 && connection.rest) {
      throw new Error('The saved profile is no longer authorized. Run auth login to reconnect.');
    }
    if (response.status === 404 && connection.rest) {
      throw new Error('The REST import configuration is unavailable. Check REST API and Prepare imports permissions.');
    }
    throw new SeedRequestError(response.status);
  }
  const value = await response.json().catch(() => null);
  const config = connection.rest ? value?.data : value;
  if (!config || typeof config.siteName !== 'string' || typeof config.announceUrl !== 'string' ||
      typeof config.source !== 'string' || !Array.isArray(config.categories) || !Array.isArray(config.tags) ||
      !Number.isSafeInteger(config.importPerMinute) || config.importPerMinute < 1 ||
      (connection.rest && !config.capabilities)) {
    throw new Error('The tracker returned invalid import configuration');
  }
  return config;
}

export function requireImportCapabilities(config: ImportConfig, capabilities: readonly ImportCapability[]) {
  // Legacy installations already authorize these routes through the API key.
  if (!config.capabilities) return;
  const missing = capabilities.filter(name => !config.capabilities?.[name]);
  if (missing.length) {
    throw new Error('Missing import permissions: ' + missing.join(', ') + '. Check REST API settings and authorize the profile again.');
  }
}

export async function publishImport(connection: ImportConnection, form: FormData) {
  const path = connection.rest ? '/api/v1/uploads' : '/api/torrents';
  const response = await request(connection, path, { method: 'POST', body: form });
  const result = await response.json().catch(() => null);
  if (response.status === 401 && connection.rest) {
    throw new Error('The saved profile is no longer authorized. Run auth login to reconnect.');
  }
  if (!response.ok || !result) {
    throw new Error('Upload failed: ' + (result?.message ?? 'HTTP ' + response.status));
  }
  return (connection.rest ? result.data : result) as {
    created?: boolean;
    message?: string;
    data: { infoHash: string };
  };
}
