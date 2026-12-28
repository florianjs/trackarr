import { createMcpHandler, McpServer } from '@modelcontextprotocol/server';
import { getRequestHeaders, sendWebResponse } from 'h3';
import { z } from 'zod';
import pkg from '../../../package.json';
import { assertMcpUnlocked, captureMcpPanicGeneration, limitMcpEntry, rejectMcpToken, requireMcpAvailable, requireMcpConnection } from '../../mcp/access';
import { createApiSession } from '../../rest/session';
import { TRACKARR_DOCS } from '../../../shared/utils/integrationDocs';
import { MCP_INSTRUCTIONS, registerDocumentation } from '../../mcp/documentation';

const MAX_ACTION_BODY = 512 * 1024;
const MAX_UPLOAD_BODY = 8 * 1024 * 1024;
const toolCall = z.object({ method: z.literal('tools/call'), params: z.object({ name: z.string() }) });

export default defineEventHandler(async event => {
  await limitMcpEntry(event, 'transport');
  const { config, settings } = await requireMcpAvailable(event);
  const panicGeneration = await captureMcpPanicGeneration();
  const { connection, scopes } = await requireMcpConnection(event, settings, 'mcp');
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
  if (large) await limitMcpEntry(event, 'large-upload');
  const body: unknown = await readBody(event);
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    throw createError({ statusCode: 400, message: 'Send one MCP request per HTTP call' });
  }
  const call = toolCall.safeParse(body);
  if (large && (!call.success || call.data.params.name !== 'upload_release')) {
    throw createError({ statusCode: 413, message: 'Only release uploads may exceed the MCP action limit' });
  }
  const api = createApiSession(event, connection, scopes, settings, config.origin, 'mcp');
  try {
    if (call.success) await api.reserve(call.data.params.name);
    const handler = createMcpHandler(() => {
      const server = new McpServer({ name: 'Trackarr', version: pkg.version, websiteUrl: TRACKARR_DOCS }, { instructions: MCP_INSTRUCTIONS });
      registerDocumentation(server);
      for (const [name, operation] of api.operations) {
        server.registerTool(name, { description: operation.description, inputSchema: operation.inputSchema, annotations: operation.annotations }, async input => ({ content: [{ type: 'text', text: JSON.stringify(await api.execute(operation, input)) }] }));
      }
      return server;
    }, { responseMode: 'json', maxRequestBodySize: MAX_UPLOAD_BODY });
    const headers = new Headers();
    for (const [key, value] of Object.entries(getRequestHeaders(event))) if (value !== undefined) headers.set(key, value);
    const response = await handler.fetch(new Request(config.resource, { method: 'POST', headers }), { parsedBody: body });
    if (!response.ok) api.fail();
    await assertMcpUnlocked();
    if (await captureMcpPanicGeneration() !== panicGeneration) rejectMcpToken(event, true, 'mcp');
    return await sendWebResponse(event, response);
  } catch (error) {
    api.fail(error);
    throw error;
  } finally {
    await api.finish();
  }
});
