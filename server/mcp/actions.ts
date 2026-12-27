import { createApp, toWebHandler, type H3Event } from 'h3';
import type { McpServer } from '@modelcontextprotocol/server';
import { eq } from 'drizzle-orm';
import { db, schema } from '../db';
import { getClientIP } from '../utils/rateLimit';
import { delegatedMembers, type DelegatedMember } from '../utils/delegatedRequest';
import { getMcpScopeRole } from '../../shared/utils/mcp';
import { assertMcpUnlocked } from './access';

export interface McpActionInput {
  method?: string;
  body?: unknown;
  params?: Record<string, string>;
  query?: Record<string, string>;
  staffScope?: string;
}
export type InvokeMcpAction = (handler: (event: H3Event) => unknown, input?: McpActionInput) => Promise<unknown>;
type McpActionHooks = { beforeWrite: () => Promise<void>; onFailure: () => void };

/** Use the annotations of the tools actually registered for this grant. A
 * name from a request alone cannot declare its own budget or reach the log. */
export function trackMcpTools(server: McpServer, hooks: { started: () => void; failed: () => void }) {
  const operations = new Map<string, 'read' | 'write'>();
  const registerTool = ((name: string, config: { annotations?: { readOnlyHint?: boolean } }, callback: (...args: unknown[]) => unknown) => {
    const observed = async (...args: unknown[]) => {
      hooks.started();
      try {
        const result = await callback(...args);
        if (result && typeof result === 'object' && 'isError' in result && result.isError === true) hooks.failed();
        return result;
      } catch (error) {
        hooks.failed();
        throw error;
      }
    };
    const tool = Reflect.apply(server.registerTool, server, [name, config, observed]);
    operations.set(name, config.annotations?.readOnlyHint === true ? 'read' : 'write');
    return tool;
  }) as McpServer['registerTool'];
  return { tools: { registerTool }, operations };
}

/** Invoke a statically registered handler on a local H3 event. The tool has
 * no URL or header parameter. Site permissions, schemas, quotas and audit
 * logging stay inside the existing handler. */
export function createMcpActionInvoker(
  event: H3Event,
  connection: { id: string; userId: string; sessionVersion: number },
  hasScope: (scope: string) => boolean,
  hooks: McpActionHooks,
): InvokeMcpAction {
  const ip = getClientIP(event);
  return async (handler, input = {}) => {
    await assertMcpUnlocked();
    let role: DelegatedMember['role'] = 'member';
    if (input.staffScope) {
      if (!hasScope(input.staffScope)) throw createError({ statusCode: 403, message: 'MCP permission required' });
      role = getMcpScopeRole(input.staffScope);
    }
    const { users } = schema;
    const [profile] = await db.select({
      username: users.username, uploaded: users.uploaded, downloaded: users.downloaded,
    }).from(users).where(eq(users.id, connection.userId)).limit(1);
    if (!profile) throw createError({ statusCode: 401, message: 'MCP account is unavailable' });
    const target = new URL('http://trackarr.internal/');
    for (const [name, value] of Object.entries(input.query ?? {})) target.searchParams.set(name, value);
    const method = input.method ?? 'GET';
    if (['POST', 'PUT', 'PATCH', 'DELETE'].includes(method)) await hooks.beforeWrite();
    const headers = new Headers();
    let body: BodyInit | undefined;
    if (input.body instanceof FormData) {
      const encoded = new Request(target, { method: 'POST', body: input.body });
      const bytes = await encoded.arrayBuffer();
      headers.set('content-type', encoded.headers.get('content-type')!);
      headers.set('content-length', String(bytes.byteLength));
      body = bytes;
    } else if (input.body !== undefined) {
      body = JSON.stringify(input.body);
      headers.set('content-type', 'application/json');
      headers.set('content-length', String(Buffer.byteLength(body)));
    }
    const app = createApp();
    app.use(actionEvent => {
      delegatedMembers.set(actionEvent, {
        connectionId: connection.id,
        ip, role,
        session: {
          id: 'mcp:' + connection.id,
          user: { ...profile, id: connection.userId, isAdmin: false, isModerator: false },
          loggedInAt: 0,
          sessionVersion: connection.sessionVersion,
        },
      });
      actionEvent.context.params = input.params ?? {};
      return handler(actionEvent);
    });
    const response = await toWebHandler(app)(new Request(target, { method, headers, body }));
    if (!response.ok) {
      hooks.onFailure();
      const error = await response.json().catch(() => null) as { message?: string } | null;
      throw createError({
        statusCode: response.status,
        message: response.status < 500 && error?.message ? error.message : 'Trackarr could not complete this action',
      });
    }
    if (response.status === 204) return null;
    return response.json();
  };
}

export function mcpText(value: unknown) {
  return { content: [{ type: 'text' as const, text: JSON.stringify(value) }] };
}
