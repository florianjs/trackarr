import { createApp, toWebHandler, type H3Event } from 'h3';
import { eq } from 'drizzle-orm';
import { db, schema } from '../db';
import { getClientIP } from '../utils/rateLimit';
import { delegatedMembers, type DelegatedMember } from '../utils/delegatedRequest';
import { getMcpScopeRole } from '../../shared/utils/mcp';
import { assertMcpUnlocked } from '../mcp/access';

export interface ApiActionInput {
  method?: string;
  body?: unknown;
  params?: Record<string, string>;
  query?: Record<string, string>;
  staffScope?: string;
  readOnly?: true;
  seedImport?: boolean;
  binaryTorrent?: boolean;
}
export type RestOperationInvoker = (handler: (event: H3Event) => unknown, input?: ApiActionInput) => Promise<unknown>;
type ApiActionHooks = { beforeWrite: () => Promise<void> };

/** Invoke a statically registered handler on a local H3 event. The tool has
 * no URL or header parameter. Site permissions, schemas, quotas and audit
 * logging stay inside the existing handler. */
export function createApiActionInvoker(
  event: H3Event,
  connection: { id: string; userId: string; sessionVersion: number },
  hasScope: (scope: string) => boolean,
  hooks: ApiActionHooks,
): RestOperationInvoker {
  const ip = getClientIP(event);
  return async (handler, input = {}) => {
    await assertMcpUnlocked();
    let role: DelegatedMember['role'] = 'member';
    if (input.staffScope) {
      if (!hasScope(input.staffScope)) throw createError({ statusCode: 403, message: 'API permission required' });
      role = getMcpScopeRole(input.staffScope);
    }
    const { users } = schema;
    const [profile] = await db.select({
      username: users.username, uploaded: users.uploaded, downloaded: users.downloaded,
    }).from(users).where(eq(users.id, connection.userId)).limit(1);
    if (!profile) throw createError({ statusCode: 401, message: 'API account is unavailable' });
    const target = new URL('http://trackarr.internal/');
    for (const [name, value] of Object.entries(input.query ?? {})) target.searchParams.set(name, value);
    const method = input.method ?? 'GET';
    if (!input.readOnly && ['POST', 'PUT', 'PATCH', 'DELETE'].includes(method)) await hooks.beforeWrite();
    const headers = new Headers();
    if (input.seedImport) headers.set('x-trackarr-import', '1');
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
      const error = await response.json().catch(() => null) as { message?: string; data?: { retryAfter?: number } } | null;
      const retryAfter = error?.data?.retryAfter;
      const limited = response.status === 429 && typeof retryAfter === 'number' && Number.isSafeInteger(retryAfter) && retryAfter > 0;
      if (limited) setHeader(event, 'Retry-After', retryAfter);
      throw createError({
        statusCode: response.status,
        message: response.status < 500 && error?.message ? error.message : 'Trackarr could not complete this action',
        ...(limited && { data: { retryAfter } }),
      });
    }
    if (response.status === 204) return null;
    if (input.binaryTorrent) {
      // Only a statically registered route may return a personalized torrent.
      const contentType = response.headers.get('content-type');
      if (!contentType?.startsWith('application/x-bittorrent')) {
        throw createError({ statusCode: 502, message: 'Unexpected torrent response' });
      }
      return response;
    }
    return response.json();
  };
}
