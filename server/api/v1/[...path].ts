import { z } from 'zod';
import { readMultipartFormData, sendWebResponse, type H3Event } from 'h3';
import {
  assertMcpUnlocked,
  captureMcpPanicGeneration,
  limitMcpEntry,
  rejectMcpToken,
  requireRestAvailable,
  requireMcpConnection,
} from '../../mcp/access';
import { MAX_TORRENT_BYTES } from '../../../shared/utils/release/crossSeed';
import { MAX_UPLOAD_SCREENSHOTS, MAX_SCREENSHOT_BYTES } from '../../../shared/utils/release/uploadLimits';
import { createApiSession } from '../../rest/session';
import { REST_DOCUMENTATION } from '../../../shared/utils/integrationDocs';

const actionsPath = /^actions\/([a-z][a-z0-9_]{0,99})$/;
const releasePath = /^releases\/([a-fA-F0-9]{40})(\/download-link)?$/;
const importTorrentPath = /^import\/torrents\/([a-fA-F0-9]{40})$/;
const uploadFields = ['seedImport', 'tmdbPosterKind', 'categoryId', 'name', 'description', 'imdbId', 'tmdbId', 'tvdbId', 'versionOf'] as const;

function pagination(event: H3Event) {
  const { limit, offset } = getQuery(event);
  return { limit: typeof limit === 'string' && /^\d+$/.test(limit) ? Number(limit) : limit,
    offset: typeof offset === 'string' && /^\d+$/.test(offset) ? Number(offset) : offset };
}

function route(event: H3Event, path: string) {
  if (event.method === 'GET') {
    if (path === 'import/config') return { name: 'get_import_config', input: () => ({}) };
    if (path === 'import/tmdb/search') return { name: 'search_import_metadata', input: () => getQuery(event) };
    const download = importTorrentPath.exec(path);
    if (download) return { name: 'download_import_torrent', input: () => ({ infoHash: download[1] }) };
    if (path === 'releases') return { name: 'search_catalog', input: () => ({ ...pagination(event), query: getQuery(event).query }) };
    if (path === 'uploads') return { name: 'list_my_uploads', input: () => pagination(event) };
    const release = releasePath.exec(path);
    if (release) return {
      name: release[2] ? 'get_release_download_link' : 'get_release', input: () => ({ infoHash: release[1] }),
    };
  }
  if (event.method === 'POST') {
    if (path === 'import/matches') return { name: 'match_import_releases', input: () => readBody(event) };
    if (path === 'uploads') return { name: 'upload_release', input: () => readUpload(event) };
    const action = actionsPath.exec(path);
    if (action) return { name: action[1]!, input: async () => (await readBody(event)) ?? {} };
  }
}

async function readUpload(event: H3Event) {
  if (getHeader(event, 'content-type')?.split(';')[0]?.trim().toLowerCase() !== 'multipart/form-data') {
    return await readBody(event);
  }
  await limitMcpEntry(event, 'large-upload');
  const screenshotsBase64: string[] = [];
  const input: Record<string, unknown> = { screenshotsBase64 };
  for (const part of (await readMultipartFormData(event)) ?? []) {
    const { name, filename, data } = part;
    if (name === 'screenshot' && filename) {
      if (screenshotsBase64.length >= MAX_UPLOAD_SCREENSHOTS || data.length > MAX_SCREENSHOT_BYTES) {
        throw createError({ statusCode: 413, message: 'Screenshot limit exceeded' });
      }
      screenshotsBase64.push(data.toString('base64'));
    } else if (name === 'torrent' && filename) {
      if ('torrentBase64' in input) throw createError({ statusCode: 400, message: 'Send one torrent file' });
      if (data.length > MAX_TORRENT_BYTES) throw createError({ statusCode: 413, message: 'Torrent exceeds the allowed size' });
      input.torrentBase64 = data.toString('base64');
    } else if (name && !filename && (name === 'tagIds' || uploadFields.some(field => field === name))) {
      if (Object.hasOwn(input, name)) throw createError({ statusCode: 400, message: 'Duplicate upload field' });
      const value = data.toString('utf8');
      if (name === 'seedImport') {
        if (value !== 'true' && value !== 'false') throw createError({ statusCode: 400, message: 'seedImport must be true or false' });
        input.seedImport = value === 'true';
      } else if (name !== 'tagIds') {
        input[name] = value;
      } else {
        try {
          input.tagIds = JSON.parse(value);
        } catch {
          throw createError({ statusCode: 400, message: 'tagIds must be a JSON array' });
        }
      }
    } else {
      throw createError({ statusCode: 400, message: 'Unknown upload field' });
    }
  }
  return input;
}

export default defineEventHandler(async event => {
  await limitMcpEntry(event, 'rest');
  const { config, settings } = await requireRestAvailable(event);
  const panicGeneration = await captureMcpPanicGeneration();
  setHeader(event, 'Cache-Control', 'no-store');
  const { connection, scopes } = await requireMcpConnection(event, settings, 'rest');
  const api = createApiSession(event, connection, scopes, settings, config.origin, 'rest');
  const path = (getRouterParam(event, 'path') ?? '').replace(/\/$/, '');
  const verifyResponse = async () => {
    await assertMcpUnlocked();
    if (await captureMcpPanicGeneration() !== panicGeneration) rejectMcpToken(event, true);
  };

  if (event.method === 'GET' && (!path || path === 'actions')) {
    await verifyResponse();
    return {
      version: 1,
      documentation: REST_DOCUMENTATION,
      actions: [...api.operations].filter(([, operation]) => !operation.resourceOnly).map(([name, { kind, description, inputSchema }]) => ({
        name, kind, description, inputSchema: z.toJSONSchema(inputSchema, { io: 'input' }),
      })),
    };
  }

  const request = route(event, path);
  const operation = request && api.operations.get(request.name);

  let data: unknown;
  try {
    if (!request || !operation || operation.resourceOnly && path.startsWith('actions/')) throw createError({ statusCode: 404, message: 'API operation unavailable' });
    await api.reserve(request.name);
    data = await api.execute(operation, await request.input());
    if (event.method === 'GET' && data === null) throw createError({ statusCode: 404, message: 'Release not found' });
  } catch (error) {
    api.fail(error);
    throw error;
  } finally {
    await api.finish();
    await verifyResponse();
  }
  if (data instanceof Response) return await sendWebResponse(event, data);
  if (request.name === 'upload_release' && path === 'uploads' &&
      data && typeof data === 'object' && 'created' in data && data.created === true) {
    setResponseStatus(event, 201);
  }
  return { data };
});
