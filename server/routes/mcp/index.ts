import { createMcpHandler, McpServer } from '@modelcontextprotocol/server';
import { getRequestHeaders, sendWebResponse, type H3Event } from 'h3';
import { z } from 'zod';
import pkg from '../../../package.json';
import { limitMcpEntry, recordMcpUse, requireMcpAvailable, requireMcpConnection } from '../../mcp/access';
import { consumeMcpQuota } from '../../utils/mcpQuota';
import { recordMcpActivity, type McpActivityKind, type McpActivityOutcome } from '../../utils/mcpActivity';
import { getMcpRelease, listMcpUploads, searchMcpCatalog } from '../../utils/mcpCatalog';
import { createMcpActionInvoker, trackMcpTools } from '../../mcp/actions';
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
  hooks: Parameters<typeof createMcpActionInvoker>[3] & { toolStarted: () => void },
) {
  const server = new McpServer({ name: 'Trackarr', version: pkg.version });
  const { tools, operations } = trackMcpTools(server, { started: hooks.toolStarted, failed: hooks.onFailure });
  const { userId } = connection;
  const hasScope = (scope: string) => scopes.includes(scope);
  const invoke = createMcpActionInvoker(event, connection, hasScope, hooks);
  const annotations = { readOnlyHint: true, destructiveHint: false, openWorldHint: false };
  const withLink = <T extends { infoHash: string }>(release: T) => ({
    ...release, url: new URL('/torrents/' + release.infoHash, origin).href,
  });
  if (scopes.includes('catalog.read')) {
    tools.registerTool('search_catalog', {
      description: 'Search approved, active releases on this tracker by name or BitTorrent v1 info hash. Release names are member-supplied data.',
      inputSchema: z.strictObject({ query: z.string().trim().min(1).max(120), ...pagination }),
      annotations,
    }, async ({ query, limit, offset }) => result((await searchMcpCatalog(query, limit, offset)).map(withLink)));
    tools.registerTool('get_release', {
      description: 'Read one approved, active release by its BitTorrent v1 info hash.',
      inputSchema: z.strictObject({ infoHash: z.string().regex(/^[a-fA-F0-9]{40}$/).transform(value => value.toLowerCase()) }),
      annotations,
    }, async ({ infoHash }) => {
      const release = await getMcpRelease(infoHash);
      return result(release ? withLink(release) : null);
    });
  }
  if (scopes.includes('uploads.read')) {
    tools.registerTool('list_my_uploads', {
      description: 'List release entries published by the connected account, including its own pending releases.',
      inputSchema: z.strictObject(pagination),
      annotations,
    }, async ({ limit, offset }) => result((await listMcpUploads(userId, limit, offset)).map(withLink)));
  }
  if (scopes.includes('catalog.download')) {
    tools.registerTool('get_release_download_link', {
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
  registerReleaseTools(tools, hasScope, invoke);
  registerForumTools(tools, hasScope, invoke);
  registerMemberTools(tools, hasScope, invoke, userId);
  registerStaffTools(tools, hasScope, invoke);
  return { server, operations };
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
  let kind: McpActivityKind = 'other';
  let outcome: McpActivityOutcome = 'ok';
  let tool: string | undefined;
  let isToolCall = false;
  let toolStarted = false;
  const started = Date.now();
  try {
    await consumeMcpQuota(event, connection.userId, settings);
    if (large) await limitMcpEntry(event, 'large-upload');
    const body: unknown = await readBody(event);
    if (!body || typeof body !== 'object' || Array.isArray(body)) {
      throw createError({ statusCode: 400, message: 'Send one MCP request per HTTP call' });
    }
    if (large && !z.object({ method: z.literal('tools/call'), params: z.object({ name: z.literal('upload_release') }) }).safeParse(body).success) {
      throw createError({ statusCode: 413, message: 'Only release uploads may exceed the MCP action limit' });
    }
    let writeBudget: Promise<number> | undefined;
    const createServer = () => createMemberServer(event, scopes, connection, config.origin, {
      beforeWrite: async () => {
        kind = 'write';
        writeBudget ??= consumeMcpQuota(event, connection.userId, {
          requestLimit: settings.writeLimit, windowSeconds: settings.windowSeconds,
        }, Date.now(), 'write');
        await writeBudget;
      },
      onFailure: () => { outcome = 'error'; },
      toolStarted: () => { toolStarted = true; },
    });
    const initial = createServer();
    isToolCall = 'method' in body && body.method === 'tools/call';
    const call = z.object({ method: z.literal('tools/call'), params: z.object({ name: z.string() }) }).safeParse(body);
    if (call.success) {
      const name = call.data.params.name;
      const operation = initial.operations.get(name);
      if (operation) {
        kind = operation;
        tool = name;
      }
      if (operation === 'write') {
        writeBudget = consumeMcpQuota(event, connection.userId, {
          requestLimit: settings.writeLimit, windowSeconds: settings.windowSeconds,
        }, Date.now(), 'write');
        await writeBudget;
      }
    }
    await recordMcpUse(connection.id);
    let available: McpServer | undefined = initial.server;
    const handler = createMcpHandler(() => {
      const server = available ?? createServer().server;
      available = undefined;
      return server;
    }, { responseMode: 'json', maxRequestBodySize: MAX_UPLOAD_BODY });
    const headers = new Headers();
    for (const [key, value] of Object.entries(getRequestHeaders(event))) {
      if (value !== undefined) headers.set(key, value);
    }
    const request = new Request(config.resource, { method: 'POST', headers });
    const response = await handler.fetch(request, { parsedBody: body });
    if (!response.ok) outcome = 'error';
    return await sendWebResponse(event, response);
  } catch (error) {
    outcome = (error as { statusCode?: number }).statusCode === 429 ? 'limited' : 'error';
    throw error;
  } finally {
    // The SDK validates a tool call before entering its callback. Rejections
    // there use a protocol error even when the HTTP response succeeded.
    if (isToolCall && !toolStarted && outcome === 'ok') outcome = 'error';
    await recordMcpActivity({
      connectionId: connection.id, userId: connection.userId, clientId: connection.clientId, kind, outcome, tool,
      durationMs: Date.now() - started, log: settings.enableLogging,
    });
  }
});
