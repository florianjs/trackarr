import { z } from 'zod';
import config from '../api/upload-assistant/config.get';
import compare from '../api/torrents/matches.post';
import download from '../api/torrents/[hash]/download.get';
import searchTmdb from '../api/tmdb/search.get';
import type { AddRestOperation, RestOperationInvoker } from './operations';

const read = { readOnlyHint: true, destructiveHint: false, openWorldHint: false };

export function appendImportOperations(
  add: AddRestOperation,
  hasScope: (scope: string) => boolean,
  invoke: RestOperationInvoker,
  origin: string,
) {
  if (hasScope('import.prepare')) {
    add('get_import_config', {
      description: 'Read import configuration. The announce URL includes the member’s passkey only with import.download.',
      resourceOnly: true,
      annotations: read,
      inputSchema: z.strictObject({}),
      async run() {
        const settings = await invoke(config) as Awaited<ReturnType<typeof config>>;
        const downloadAllowed = hasScope('import.download');
        const announceUrl = new URL(settings.announceUrl);
        if (!downloadAllowed) announceUrl.searchParams.delete('passkey');
        return {
          ...settings,
          announceUrl: announceUrl.href,
          source: new URL(origin).hostname,
          capabilities: {
            match: hasScope('import.match'),
            download: downloadAllowed,
            metadata: hasScope('import.metadata'),
            publish: hasScope('uploads.create'),
          },
        };
      },
    });
  }
  if (hasScope('import.match')) {
    add('match_import_releases', {
      description: 'Compare a batch of v1 info hashes and seed fingerprints.',
      resourceOnly: true,
      annotations: read,
      inputSchema: z.strictObject({
        hashes: z.array(z.string().regex(/^[a-f0-9]{40}$/)).min(1).max(200),
        fingerprints: z.array(z.string().regex(/^[a-f0-9]{64}$/)).max(200),
      }),
      run: body => invoke(compare, { method: 'POST', body, readOnly: true }),
    });
  }
  if (hasScope('import.metadata')) {
    add('search_import_metadata', {
      description: 'Search configured TMDb metadata during an import.',
      resourceOnly: true,
      annotations: read,
      inputSchema: z.strictObject({
        q: z.string().trim().min(1).max(200),
        language: z.string().regex(/^[a-z]{2}(-[A-Z]{2})?$/).optional(),
      }),
      run: ({ q, language }) => invoke(searchTmdb, { query: { q, ...(language ? { language } : {}) } }),
    });
  }
  if (hasScope('import.download')) {
    add('download_import_torrent', {
      description: 'Download the member’s personalized torrent with its primary announce URL.',
      resourceOnly: true,
      annotations: read,
      inputSchema: z.strictObject({ infoHash: z.string().regex(/^[a-fA-F0-9]{40}$/) }),
      run: ({ infoHash }) => invoke(download, {
        params: { hash: infoHash }, seedImport: true, binaryTorrent: true,
      }),
    });
  }
}
