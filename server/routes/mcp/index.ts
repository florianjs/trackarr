import { createMcpHandler, McpServer } from '@modelcontextprotocol/server';
import { getRequestHeaders, sendWebResponse } from 'h3';
import { z } from 'zod';
import pkg from '../../../package.json';
import { limitMcpEntry, recordMcpUse, requireMcpAvailable, requireMcpConnection } from '../../mcp/access';
import { consumeMcpQuota } from '../../utils/mcpQuota';
import { getMcpRelease, listMcpUploads, searchMcpCatalog } from '../../utils/mcpCatalog';

const pagination = {
  limit: z.number().int().min(1).max(25).default(10),
  offset: z.number().int().min(0).max(500).default(0),
};

function result(value: unknown) {
  return { content: [{ type: 'text' as const, text: JSON.stringify(value) }] };
}

function createMemberServer(scopes: readonly string[], userId: string, origin: string) {
  const server = new McpServer({ name: 'Trackarr', version: pkg.version });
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
  if (Number(length) > 32768) throw createError({ statusCode: 413, message: 'MCP request too large' });
  if (getHeader(event, 'content-type')?.split(';')[0]?.trim().toLowerCase() !== 'application/json') {
    throw createError({ statusCode: 415, message: 'MCP requests must use JSON' });
  }
  const body: unknown = await readBody(event);
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    throw createError({ statusCode: 400, message: 'Send one MCP request per HTTP call' });
  }
  await consumeMcpQuota(event, connection.userId, settings);
  await recordMcpUse(connection.id);
  const handler = createMcpHandler(() => createMemberServer(scopes, connection.userId, config.origin), {
    responseMode: 'json',
    maxRequestBodySize: 32768,
  });
  const headers = new Headers();
  for (const [key, value] of Object.entries(getRequestHeaders(event))) {
    if (value !== undefined) headers.set(key, value);
  }
  const request = new Request(config.resource, { method: 'POST', headers });
  return sendWebResponse(event, await handler.fetch(request, { parsedBody: body }));
});
