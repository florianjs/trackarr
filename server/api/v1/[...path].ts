import { z } from 'zod';
import { type H3Event } from 'h3';
import {
  assertMcpUnlocked,
  captureMcpPanicGeneration,
  limitMcpEntry,
  rejectMcpToken,
  requireRestAvailable,
  requireMcpConnection,
} from '../../mcp/access';
import { createApiSession } from '../../rest/session';
import { REST_DOCUMENTATION } from '../../../shared/utils/integrationDocs';

const actionsPath = /^actions\/([a-z][a-z0-9_]{0,99})$/;
const releasePath = /^releases\/([a-fA-F0-9]{40})(\/download-link)?$/;

function pagination(event: H3Event) {
  const { limit, offset } = getQuery(event);
  return { limit: typeof limit === 'string' && /^\d+$/.test(limit) ? Number(limit) : limit,
    offset: typeof offset === 'string' && /^\d+$/.test(offset) ? Number(offset) : offset };
}

function route(event: H3Event, path: string) {
  if (event.method === 'GET') {
    if (path === 'releases') return { name: 'search_catalog', input: () => ({ ...pagination(event), query: getQuery(event).query }) };
    if (path === 'uploads') return { name: 'list_my_uploads', input: () => pagination(event) };
    const release = releasePath.exec(path);
    if (release) return {
      name: release[2] ? 'get_release_download_link' : 'get_release', input: () => ({ infoHash: release[1] }),
    };
  }
  if (event.method === 'POST') {
    const action = actionsPath.exec(path);
    if (action) return { name: action[1]!, input: async () => (await readBody(event)) ?? {} };
  }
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
  if (!request || !operation || operation.resourceOnly && path.startsWith('actions/')) throw createError({ statusCode: 404, message: 'API operation unavailable' });

  let data: unknown;
  try {
    await api.reserve(request.name);
    data = await api.execute(operation, await request.input());
    if (event.method === 'GET' && data === null) throw createError({ statusCode: 404, message: 'Release not found' });
  } catch (error) {
    api.fail(error);
    throw error;
  } finally {
    await api.finish();
  }
  await verifyResponse();
  return { data };
});
