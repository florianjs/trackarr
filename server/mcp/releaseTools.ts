import type { H3Event } from 'h3';
import { McpServer } from '@modelcontextprotocol/server';
import { z } from 'zod';
import { MAX_TORRENT_BYTES } from '../../shared/utils/release/crossSeed';
import upload from '../api/torrents/index.post';
import edit from '../api/torrents/[hash]/index.patch';
import updateTags from '../api/torrents/[hash]/tags.put';
import addComment from '../api/torrents/[hash]/comments.post';
import editComment from '../api/torrents/comments/[id].patch';
import listWatchlist from '../api/watchlist/index.get';
import saveWatch from '../api/watchlist/index.post';
import removeWatch from '../api/watchlist/[id].delete';
import approve from '../api/mod/torrents/[hash]/approve.post';

type Invocation = {
  body?: unknown;
  params?: Record<string, string>;
  query?: Record<string, string>;
  method?: string;
  staffScope?: 'moderation.releases';
};
export type McpRouteInvoker = (handler: (event: H3Event) => unknown, input?: Invocation) => Promise<unknown>;

function publicValue(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(publicValue);
  if (!value || typeof value !== 'object') return value;
  return Object.fromEntries(Object.entries(value as Record<string, unknown>)
    .filter(([key]) => !['apiKey', 'passkey', 'torrentData', 'privateTorrent', 'magnetLink'].includes(key))
    .map(([key, item]) => [key, publicValue(item)]));
}
function response(value: unknown) {
  return { content: [{ type: 'text' as const, text: JSON.stringify(publicValue(value)) }] };
}

const hash = z.string().regex(/^[a-fA-F0-9]{40}$/).transform(value => value.toLowerCase());
const page = z.number().int().min(1).max(100).default(1);
const limit = z.number().int().min(1).max(25).default(10);
const tags = z.array(z.uuid()).max(10).default([]);
const writeAnnotations = { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false };
const readAnnotations = { readOnlyHint: true, destructiveHint: false, openWorldHint: false };

/** Registers actions that preserve the Trackarr route handlers as the single
 * source of validation, rights, rate limiting, moderation and audit rules. */
export function registerReleaseTools(
  server: Pick<McpServer, 'registerTool'>,
  hasScope: (scope: string) => boolean,
  invoke: McpRouteInvoker,
) {
  if (hasScope('uploads.create')) {
    server.registerTool('upload_release', {
      description: 'Upload one private BitTorrent v1 .torrent supplied as base64. Trackarr validates it and applies the connected member’s upload and moderation rules.',
      inputSchema: z.strictObject({ torrentBase64: z.string().min(1).max(Math.ceil(MAX_TORRENT_BYTES * 4 / 3) + 8), categoryId: z.uuid().optional(), name: z.string().trim().min(1).max(255).optional(), description: z.string().max(50_000).optional(), tagIds: tags, imdbId: z.string().max(200).optional(), tmdbId: z.union([z.string().max(200), z.number()]).optional(), tvdbId: z.union([z.string().max(200), z.number()]).optional(), versionOf: hash.optional() }), annotations: writeAnnotations,
    }, async ({ torrentBase64, categoryId, name, description, tagIds, imdbId, tmdbId, tvdbId, versionOf }) => {
      let bytes: Buffer;
      try {
        if (!/^[A-Za-z0-9+/]*={0,2}$/.test(torrentBase64) || torrentBase64.length % 4 === 1) throw new Error();
        bytes = Buffer.from(torrentBase64, 'base64');
      } catch { return response({ success: false, message: 'Invalid base64 torrent data' }); }
      if (!bytes.length || bytes.length > MAX_TORRENT_BYTES) return response({ success: false, message: 'Torrent exceeds the allowed size' });
      const form = new FormData();
      const torrentBytes = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
      form.set('torrent', new Blob([torrentBytes], { type: 'application/x-bittorrent' }), 'release.torrent');
      if (categoryId) form.set('categoryId', categoryId);
      if (name) form.set('name', name);
      if (description !== undefined) form.set('description', description);
      if (tagIds.length) form.set('tags', JSON.stringify(tagIds));
      if (imdbId) form.set('imdbId', imdbId);
      if (tmdbId !== undefined) form.set('tmdbId', String(tmdbId));
      if (tvdbId !== undefined) form.set('tvdbId', String(tvdbId));
      if (versionOf) form.set('versionOf', versionOf);
      return response(await invoke(upload, { method: 'POST', body: form }));
    });
  }
  if (hasScope('uploads.edit')) {
    server.registerTool('edit_my_release', {
      description: 'Edit a release owned by the connected member.',
      inputSchema: z.strictObject({ infoHash: hash, name: z.string().trim().min(1).max(255).optional(), description: z.string().max(50_000).nullable().optional(), categoryId: z.union([z.uuid(), z.literal('')]).nullable().optional(), imdbId: z.union([z.string().max(200), z.number()]).nullable().optional(), tmdbId: z.union([z.string().max(200), z.number()]).nullable().optional(), tvdbId: z.union([z.string().max(200), z.number()]).nullable().optional() }), annotations: writeAnnotations,
    }, async ({ infoHash, ...body }) => response(await invoke(edit, { method: 'PATCH', params: { hash: infoHash }, body })));
    server.registerTool('set_my_release_tags', {
      description: 'Replace tags of a release owned by the connected member.', inputSchema: z.strictObject({ infoHash: hash, tagIds: tags }), annotations: writeAnnotations,
    }, async ({ infoHash, tagIds }) => response(await invoke(updateTags, { method: 'PUT', params: { hash: infoHash }, body: { tagIds } })));
  }
  if (hasScope('catalog.comment')) {
    server.registerTool('comment_on_release', {
      description: 'Post one comment on a release visible to the connected member.', inputSchema: z.strictObject({ infoHash: hash, content: z.string().trim().min(1).max(50_000), replyTo: z.uuid().nullable().optional() }), annotations: writeAnnotations,
    }, async ({ infoHash, ...body }) => response(await invoke(addComment, { method: 'POST', params: { hash: infoHash }, body })));
    server.registerTool('edit_my_release_comment', {
      description: 'Edit a release comment written by the connected member.',
      inputSchema: z.strictObject({ commentId: z.uuid(), content: z.string().trim().min(1).max(50_000) }),
      annotations: writeAnnotations,
    }, async ({ commentId, content }) => response(await invoke(editComment, {
      method: 'PATCH', params: { id: commentId }, body: { content },
    })));
  }
  if (hasScope('watchlist.read')) {
    server.registerTool('get_watchlist', {
      description: 'Read the connected member’s release watchlist.', inputSchema: z.strictObject({ page, limit, onlyNew: z.boolean().default(false) }), annotations: readAnnotations,
    }, async ({ page, limit, onlyNew }) => response(await invoke(listWatchlist, { method: 'GET', query: { type: 'torrent', page: String(page), limit: String(limit), onlyNew: onlyNew ? '1' : '0' } })));
  }
  if (hasScope('watchlist.write')) {
    server.registerTool('save_release', {
      description: 'Save a visible release to the connected member’s watchlist. Safe to repeat.', inputSchema: z.strictObject({ infoHash: hash }), annotations: { ...writeAnnotations, idempotentHint: true },
    }, async ({ infoHash }) => response(await invoke(saveWatch, { method: 'POST', body: { targetType: 'torrent', targetId: infoHash } })));
    server.registerTool('remove_saved_release', {
      description: 'Remove one release from the member’s watchlist. It can be saved again.', inputSchema: z.strictObject({ watchlistEntryId: z.uuid() }), annotations: { ...writeAnnotations, idempotentHint: true },
    }, async ({ watchlistEntryId }) => response(await invoke(removeWatch, { method: 'DELETE', params: { id: watchlistEntryId } })));
  }
  if (hasScope('moderation.releases')) {
    server.registerTool('approve_release', {
      description: 'Approve a pending release. The connected account must already have moderator access.', inputSchema: z.strictObject({ infoHash: hash }), annotations: { ...writeAnnotations, destructiveHint: true },
    }, async ({ infoHash }) => response(await invoke(approve, { method: 'POST', params: { hash: infoHash }, staffScope: 'moderation.releases' })));
    server.registerTool('edit_release_as_moderator', {
      description: 'Edit a release as a moderator. Existing Trackarr moderator rules and auditing apply.', inputSchema: z.strictObject({ infoHash: hash, name: z.string().trim().min(1).max(255).optional(), description: z.string().max(50_000).nullable().optional(), categoryId: z.union([z.uuid(), z.literal('')]).nullable().optional(), imdbId: z.union([z.string().max(200), z.number()]).nullable().optional(), tmdbId: z.union([z.string().max(200), z.number()]).nullable().optional(), tvdbId: z.union([z.string().max(200), z.number()]).nullable().optional() }), annotations: { ...writeAnnotations, destructiveHint: true },
    }, async ({ infoHash, ...body }) => response(await invoke(edit, { method: 'PATCH', params: { hash: infoHash }, body, staffScope: 'moderation.releases' })));
  }
}
