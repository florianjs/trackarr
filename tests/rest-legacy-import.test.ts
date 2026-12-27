import { describe, expect, it } from 'vitest';
import { legacyImportOperation, legacyImportPolicy } from '../server/utils/restLegacyImportPolicy';

describe('legacy tk import compatibility', () => {
  it('allows only the established upload CLI routes', () => {
    expect(legacyImportOperation('GET', '/api/upload-assistant/config')).toBe('config');
    expect(legacyImportOperation('POST', '/api/torrents/matches')).toBe('match');
    expect(legacyImportOperation('POST', '/api/torrents')).toBe('upload');
    expect(legacyImportOperation('GET', '/api/torrents/' + 'a'.repeat(40) + '/download')).toBe('download');
    expect(legacyImportOperation('GET', '/api/tmdb/search?query=x')).toBe('metadata');
    expect(legacyImportOperation('GET', '/api/torrents')).toBeNull();
    expect(legacyImportOperation('PATCH', '/api/torrents/' + 'a'.repeat(40))).toBeNull();
    expect(legacyImportOperation('POST', '/api/torznab/api')).toBeNull();
  });

  it('keeps legacy imports on by default while API REST starts disabled', () => {
    expect(legacyImportPolicy({})).toEqual({ apiEnabled: false, legacyImportEnabled: true });
    expect(legacyImportPolicy({ apiEnabled: true, legacyImportEnabled: false }))
      .toEqual({ apiEnabled: true, legacyImportEnabled: false });
  });
});
