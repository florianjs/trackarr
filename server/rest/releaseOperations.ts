import { z } from 'zod';
import type { MultiPartData } from 'h3';
import { MAX_TORRENT_BYTES } from '../../shared/utils/release/crossSeed';
import { MAX_UPLOAD_TAGS, MAX_UPLOAD_SCREENSHOTS, MAX_SCREENSHOT_BYTES } from '../../shared/utils/release/uploadLimits';
import { publishTorrent } from '../api/torrents/index.post';
import edit from '../api/torrents/[hash]/index.patch';
import { torrentTagIdsSchema } from '../utils/torrentTags';
import updateTags from '../api/torrents/[hash]/tags.put';
import addComment from '../api/torrents/[hash]/comments.post';
import editComment from '../api/torrents/comments/[id].patch';
import listWatchlist from '../api/watchlist/index.get';
import saveWatch from '../api/watchlist/index.post';
import removeWatch from '../api/watchlist/[id].delete';
import approve from '../api/mod/torrents/[hash]/approve.post';
import type { AddRestOperation, RestOperationInvoker } from './operations';

const hash = z
  .string()
  .regex(/^[a-fA-F0-9]{40}$/)
  .transform((value) => value.toLowerCase());
const write = { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false };
const read = { readOnlyHint: true, destructiveHint: false, openWorldHint: false };
const page = z.number().int().min(1).max(100).default(1);
const limit = z.number().int().min(1).max(25).default(10);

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
        downloadRoleIds: z.array(z.uuid()).max(50).default([]),
        seedImport: z.boolean().default(false),
        tmdbPosterKind: z.enum(['movie', 'tv']).optional(),
      }),
      annotations: write,
      async run({
        torrentBase64, screenshotsBase64, categoryId, name, description, tagIds,
        imdbId, tmdbId, tvdbId, versionOf, downloadRoleIds, seedImport, tmdbPosterKind,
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
          downloadRoleIds: downloadRoleIds.length ? JSON.stringify(downloadRoleIds) : undefined,
          tags: tagIds.length ? JSON.stringify(tagIds) : undefined,
        };
        for (const [field, value] of Object.entries(fields)) {
          if (value !== undefined) parts.push({ name: field, data: Buffer.from(String(value)) });
        }
        return publicValue(await invoke(event => publishTorrent(event, parts), { method: 'POST', seedImport }));
      },
    });
  if (hasScope('uploads.edit')) {
    const editSchema = z.strictObject({
      infoHash: hash, name: z.string().trim().min(1).max(255).optional(),
      description: z.string().max(50_000).nullable().optional(),
      categoryId: z.union([z.uuid(), z.literal('')]).nullable().optional(),
      imdbId: z.union([z.string().max(200), z.number()]).nullable().optional(),
      tmdbId: z.union([z.string().max(200), z.number()]).nullable().optional(),
      tvdbId: z.union([z.string().max(200), z.number()]).nullable().optional(),
      downloadRoleIds: z.array(z.uuid()).max(50).optional(),
    });
    add('edit_my_release', {
      description: 'Edit a release owned by the authenticated account.', inputSchema: editSchema, annotations: write,
      run: async ({ infoHash, ...body }) => publicValue(await invoke(edit, { method: 'PATCH', params: { hash: infoHash }, body })),
    });
    add('set_my_release_tags', {
      description: 'Replace tags of a release owned by the authenticated account.', inputSchema: z.strictObject({ infoHash: hash, tagIds: torrentTagIdsSchema }), annotations: write,
      run: async ({ infoHash, tagIds }) => publicValue(await invoke(updateTags, { method: 'PUT', params: { hash: infoHash }, body: { tagIds } })),
    });
  }
  if (hasScope('catalog.comment')) {
    add('comment_on_release', {
      description: 'Post one comment on a visible release.', inputSchema: z.strictObject({ infoHash: hash, content: z.string().trim().min(1).max(50_000), replyTo: z.uuid().nullable().optional() }), annotations: write,
      run: async ({ infoHash, ...body }) => publicValue(await invoke(addComment, { method: 'POST', params: { hash: infoHash }, body })),
    });
    add('edit_my_release_comment', {
      description: 'Edit a release comment written by the authenticated account.', inputSchema: z.strictObject({ commentId: z.uuid(), content: z.string().trim().min(1).max(50_000) }), annotations: write,
      run: async ({ commentId, content }) => publicValue(await invoke(editComment, { method: 'PATCH', params: { id: commentId }, body: { content } })),
    });
  }
  if (hasScope('watchlist.read')) add('get_watchlist', {
    description: 'Read the authenticated account watchlist.', inputSchema: z.strictObject({ page, limit, onlyNew: z.boolean().default(false) }), annotations: read,
    run: async ({ page, limit, onlyNew }) => publicValue(await invoke(listWatchlist, { method: 'GET', query: { type: 'torrent', page: String(page), limit: String(limit), onlyNew: onlyNew ? '1' : '0' } })),
  });
  if (hasScope('watchlist.write')) {
    add('save_release', {
      description: 'Save a visible release to the watchlist.', inputSchema: z.strictObject({ infoHash: hash }), annotations: { ...write, idempotentHint: true },
      run: async ({ infoHash }) => publicValue(await invoke(saveWatch, { method: 'POST', body: { targetType: 'torrent', targetId: infoHash } })),
    });
    add('remove_saved_release', {
      description: 'Remove one release from the watchlist.', inputSchema: z.strictObject({ watchlistEntryId: z.uuid() }), annotations: { ...write, idempotentHint: true },
      run: async ({ watchlistEntryId }) => publicValue(await invoke(removeWatch, { method: 'DELETE', params: { id: watchlistEntryId } })),
    });
  }
  if (hasScope('moderation.releases')) {
    add('approve_release', {
      description: 'Approve a pending release.', inputSchema: z.strictObject({ infoHash: hash }), annotations: { ...write, destructiveHint: true },
      run: async ({ infoHash }) => publicValue(await invoke(approve, { method: 'POST', params: { hash: infoHash }, staffScope: 'moderation.releases' })),
    });
    add('edit_release_as_moderator', {
      description: 'Edit a release as a moderator.', inputSchema: z.strictObject({
        infoHash: hash, name: z.string().trim().min(1).max(255).optional(), description: z.string().max(50_000).nullable().optional(),
        categoryId: z.union([z.uuid(), z.literal('')]).nullable().optional(), imdbId: z.union([z.string().max(200), z.number()]).nullable().optional(),
        tmdbId: z.union([z.string().max(200), z.number()]).nullable().optional(), tvdbId: z.union([z.string().max(200), z.number()]).nullable().optional(),
        downloadRoleIds: z.array(z.uuid()).max(50).optional(),
      }), annotations: { ...write, destructiveHint: true },
      run: async ({ infoHash, ...body }) => publicValue(await invoke(edit, { method: 'PATCH', params: { hash: infoHash }, body, staffScope: 'moderation.releases' })),
    });
  }
}
