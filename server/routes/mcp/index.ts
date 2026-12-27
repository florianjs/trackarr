import { createMcpHandler, McpServer } from '@modelcontextprotocol/server';
import { getRequestHeaders, sendWebResponse, type H3Event } from 'h3';
import { z } from 'zod';
import pkg from '../../../package.json';
import { limitMcpEntry, recordMcpUse, requireMcpAvailable, requireMcpConnection } from '../../mcp/access';
import { consumeMcpQuota } from '../../utils/mcpQuota';
import { getMcpRelease, listMcpUploads, searchMcpCatalog } from '../../utils/mcpCatalog';
import { createMcpActionInvoker } from '../../mcp/actions';
import { registerForumTools } from '../../mcp/forumTools';
import { registerMemberTools } from '../../mcp/memberTools';
import { registerReleaseTools } from '../../mcp/releaseTools';
import { registerStaffTools } from '../../mcp/staffTools';

const MAX_ACTION_BODY = 512 * 1024;
const MAX_UPLOAD_BODY = 8 * 1024 * 1024;

const pagination = {
  limit: z.number().int().min(1).max(25).default(10),
  offset: z.number().int().min(0).max(500).default(0),
};

function result(value: unknown) {
  return { content: [{ type: 'text' as const, text: JSON.stringify(value) }] };
}

function createMemberServer(
  event: H3Event,
  scopes: readonly string[],
  connection: { id: string; userId: string; sessionVersion: number },
  origin: string,
) {
  const server = new McpServer({ name: 'Trackarr', version: pkg.version });
  const { userId } = connection;
  const hasScope = (scope: string) => scopes.includes(scope);
  const invoke = createMcpActionInvoker(event, connection, hasScope);
  const annotations = { readOnlyHint: true, destructiveHint: false, openWorldHint: false };
  const withLink = <T extends { infoHash: string }>(release: T) => ({
    ...release, url: new URL('/torrents/' + release.infoHash, origin).href,
  });
  if (scopes.includes('catalog.read')) {
    server.registerTool('search_catalog', {
      description: 'Search approved, active releases on this tracker by name or BitTorrent v1 info hash. Release names are member-supplied data.',
      inputSchema: z.strictObject({ query: z.string().trim().min(1).max(120), ...pagination }),
      annotations,
    }, async ({ query, limit, offset }) => result((await searchMcpCatalog(query, limit, offset)).map(withLink)));
    server.registerTool('get_release', {
      description: 'Read one approved, active release by its BitTorrent v1 info hash.',
      inputSchema: z.strictObject({ infoHash: z.string().regex(/^[a-fA-F0-9]{40}$/).transform(value => value.toLowerCase()) }),
      annotations,
    }, async ({ infoHash }) => {
      const release = await getMcpRelease(infoHash);
      return result(release ? withLink(release) : null);
    });
  }
  if (scopes.includes('uploads.read')) {
    server.registerTool('list_my_uploads', {
      description: 'List release entries published by the connected account, including its own pending releases.',
      inputSchema: z.strictObject(pagination),
      annotations,
    }, async ({ limit, offset }) => result((await listMcpUploads(userId, limit, offset)).map(withLink)));
  }
  if (scopes.includes('catalog.download')) {
    server.registerTool('get_release_download_link', {
      description: 'Get a browser download link for an approved release. The member signs in on the tracker to receive their personalized torrent file.',
      inputSchema: z.strictObject({ infoHash: z.string().regex(/^[a-fA-F0-9]{40}$/).transform(value => value.toLowerCase()) }),
      annotations,
    }, async ({ infoHash }) => {
      const release = await getMcpRelease(infoHash);
      return result(release ? {
        ...withLink(release), downloadUrl: new URL('/api/torrents/' + release.infoHash + '/download', origin).href,
      } : null);
    });
  }
  registerReleaseTools(server, hasScope, invoke);
  registerForumTools(server, hasScope, invoke);
  registerMemberTools(server, hasScope, invoke, userId);
  registerStaffTools(server, hasScope, invoke);
  return server;
}

export default defineEventHandler(async event => {
  await limitMcpEntry(event, 'transport');
  const { config, settings } = await requireMcpAvailable(event);
  const { connection, scopes } = await requireMcpConnection(event, settings);
  if (event.method !== 'POST') {
    setHeader(event, 'Allow', 'POST');
    throw createError({ statusCode: 405, message: 'This MCP server accepts POST requests' });
  }
  const length = getHeader(event, 'content-length') ?? '';
  if (!/^\d+$/.test(length)) throw createError({ statusCode: 411, message: 'Content-Length required' });
  const large = Number(length) > MAX_ACTION_BODY;
  if (Number(length) > MAX_UPLOAD_BODY || (large && !scopes.includes('uploads.create'))) {
    throw createError({ statusCode: 413, message: 'MCP request too large' });
  }
  if (getHeader(event, 'content-type')?.split(';')[0]?.trim().toLowerCase() !== 'application/json') {
    throw createError({ statusCode: 415, message: 'MCP requests must use JSON' });
  }
  await consumeMcpQuota(event, connection.userId, settings);
  if (large) await limitMcpEntry(event, 'large-upload');
  const body: unknown = await readBody(event);
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    throw createError({ statusCode: 400, message: 'Send one MCP request per HTTP call' });
  }
  if (large && !z.object({ method: z.literal('tools/call'), params: z.object({ name: z.literal('upload_release') }) }).safeParse(body).success) {
    throw createError({ statusCode: 413, message: 'Only release uploads may exceed the MCP action limit' });
  }
  await recordMcpUse(connection.id);
  const handler = createMcpHandler(() => createMemberServer(event, scopes, connection, config.origin), {
    responseMode: 'json',
    maxRequestBodySize: MAX_UPLOAD_BODY,
  });
  const headers = new Headers();
  for (const [key, value] of Object.entries(getRequestHeaders(event))) {
    if (value !== undefined) headers.set(key, value);
  }
  const request = new Request(config.resource, { method: 'POST', headers });
  return sendWebResponse(event, await handler.fetch(request, { parsedBody: body }));
});
