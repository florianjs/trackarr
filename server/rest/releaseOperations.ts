import { z } from 'zod';
import type { MultiPartData } from 'h3';
import { MAX_TORRENT_BYTES } from '../../shared/utils/release/crossSeed';
import { MAX_UPLOAD_TAGS, MAX_UPLOAD_SCREENSHOTS, MAX_SCREENSHOT_BYTES } from '../../shared/utils/release/uploadLimits';
import { publishTorrent } from '../api/torrents/index.post';
import type { AddRestOperation, RestOperationInvoker } from './operations';

const hash = z
  .string()
  .regex(/^[a-fA-F0-9]{40}$/)
  .transform((value) => value.toLowerCase());
const write = { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false };

function publicValue(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(publicValue);
  if (!value || typeof value !== 'object') return value;
  return Object.fromEntries(
    Object.entries(value as Record<string, unknown>)
      .filter(([key]) => !['apiKey', 'passkey', 'torrentData', 'privateTorrent', 'magnetLink'].includes(key))
      .map(([key, item]) => [key, publicValue(item)]),
  );
}

function decodeUploadFile(encoded: string, limit: number, label: string) {
  if (!/^[A-Za-z0-9+/]*={0,2}$/.test(encoded) || encoded.length % 4 === 1) {
    throw createError({ statusCode: 400, message: `Invalid base64 ${label} data` });
  }
  const bytes = Buffer.from(encoded, 'base64');
  if (!bytes.length) throw createError({ statusCode: 400, message: `Empty ${label} data` });
  if (bytes.length > limit) throw createError({ statusCode: 413, message: `${label} exceeds the allowed size` });
  return bytes;
}

export function appendReleaseOperations(
  add: AddRestOperation,
  hasScope: (scope: string) => boolean,
  invoke: RestOperationInvoker,
) {
  if (hasScope('uploads.create'))
    add('upload_release', {
      description: 'Upload one BitTorrent v1 .torrent, with optional WebP screenshots supplied as base64.',
      inputSchema: z.strictObject({
        torrentBase64: z
          .string()
          .min(1)
          .max(Math.ceil((MAX_TORRENT_BYTES * 4) / 3) + 8),
        categoryId: z.uuid().optional(),
        name: z.string().trim().min(1).max(255).optional(),
        description: z.string().max(50_000).optional(),
        tagIds: z.array(z.uuid()).max(MAX_UPLOAD_TAGS).default([]),
        screenshotsBase64: z.array(z.string().min(1).max(Math.ceil(MAX_SCREENSHOT_BYTES * 4 / 3) + 8))
          .max(MAX_UPLOAD_SCREENSHOTS).default([]),
        imdbId: z.string().max(200).optional(),
        tmdbId: z.union([z.string().max(200), z.number()]).optional(),
        tvdbId: z.union([z.string().max(200), z.number()]).optional(),
        versionOf: hash.optional(),
        seedImport: z.boolean().default(false),
        tmdbPosterKind: z.enum(['movie', 'tv']).optional(),
      }),
      annotations: write,
      async run({
        torrentBase64, screenshotsBase64, categoryId, name, description, tagIds,
        imdbId, tmdbId, tvdbId, versionOf, seedImport, tmdbPosterKind,
      }) {
        if (seedImport && !hasScope('import.prepare')) {
          throw createError({ statusCode: 403, message: 'Import preparation permission required to restore an export' });
        }
        if (tmdbPosterKind && (!seedImport || !hasScope('import.metadata'))) {
          throw createError({ statusCode: 403, message: 'Import metadata permission required for an imported poster' });
        }
        const torrent = decodeUploadFile(torrentBase64, MAX_TORRENT_BYTES, 'torrent');
        const parts: MultiPartData[] = [{ name: 'torrent', filename: 'release.torrent', data: torrent }];
        for (const screenshot of screenshotsBase64) {
          const image = decodeUploadFile(screenshot, MAX_SCREENSHOT_BYTES, 'screenshot');
          parts.push({ name: 'screenshot', data: image });
        }
        const fields = {
          categoryId, name, description, imdbId, tmdbId, tvdbId, versionOf, tmdbPosterKind,
          tags: tagIds.length ? JSON.stringify(tagIds) : undefined,
        };
        for (const [field, value] of Object.entries(fields)) {
          if (value !== undefined) parts.push({ name: field, data: Buffer.from(String(value)) });
        }
        return publicValue(await invoke(event => publishTorrent(event, parts), { method: 'POST', seedImport }));
      },
    });
}
