export type LegacyImportOperation = 'config' | 'match' | 'upload' | 'download' | 'metadata';

/**
 * The upload CLI predates the public REST API. Keep its small bearer-key
 * surface explicit so an API key never quietly becomes a general API token.
 */
export function legacyImportOperation(method: string, pathname: string): LegacyImportOperation | null {
  const normalized = pathname.split('?')[0]!.replace(/\/+$/, '') || '/';
  const verb = method.toUpperCase();
  if (verb === 'GET' && normalized === '/api/upload-assistant/config') return 'config';
  if (verb === 'POST' && normalized === '/api/torrents/matches') return 'match';
  if (verb === 'POST' && normalized === '/api/torrents') return 'upload';
  if (verb === 'GET' && /^\/api\/torrents\/[a-f0-9]{40}\/download$/i.test(normalized)) return 'download';
  if (verb === 'GET' && normalized === '/api/tmdb/search') return 'metadata';
  return null;
}

export interface RestApiCompatibilitySettings {
  apiEnabled?: boolean;
  legacyImportEnabled?: boolean;
}

export function legacyImportPolicy(settings: RestApiCompatibilitySettings) {
  return {
    apiEnabled: settings.apiEnabled === true,
    // Existing deployments gain the public API switch with imports unchanged.
    legacyImportEnabled: settings.legacyImportEnabled !== false,
  };
}
