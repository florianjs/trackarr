import { and, eq, gt, or, isNull, lt } from 'drizzle-orm';
import type { H3Event } from 'h3';
import { db, schema } from '../db';
import { readAuthUser, type AuthUserState } from '../utils/adminAuth';
import { getClientIP, rateLimit } from '../utils/rateLimit';
import { staffNetwork } from '../utils/staffNetwork';
import { getSettingFresh, isStaffTwoFactorRequired, SETTINGS_KEYS } from '../utils/settings';
import { staffNeedsTwoFactor } from '../../shared/utils/twoFactor';
import { isRestImportScope, mcpScopesForRole, type McpScope, type McpSettings } from '../../shared/utils/mcp';
import { readMcpSettings } from '../utils/mcpSettings';
import { mcpConfig } from './config';
import { getMcpProvider } from './provider';
import { isMcpAccountBlocked } from '../utils/mcpActivity';
import { isDemoMode } from '../utils/demo';
import type { SettingsExecutor } from '../utils/settings';

export type ApiSurface = 'rest' | 'mcp';

/** Snapshot at OAuth ingress. Adapter writes compare it under the panic lock. */
export async function captureMcpPanicGeneration(executor: SettingsExecutor = db) {
  return getSettingFresh(SETTINGS_KEYS.MCP_PANIC_GENERATION, executor);
}

export function checkMcpHost(event: H3Event) {
  const requestOrigin = getHeader(event, 'origin');
  if (!mcpConfig || getHeader(event, 'host')?.toLowerCase() !== mcpConfig.host ||
      (requestOrigin !== undefined && requestOrigin !== mcpConfig.origin)) {
    throw createError({ statusCode: 403, message: 'Integration origin refused' });
  }
}

export async function assertMcpUnlocked(executor: SettingsExecutor = db) {
  const [state] = await executor.select({ locked: schema.panicState.isEncrypted }).from(schema.panicState).limit(1);
  if (state?.locked) throw createError({ statusCode: 423, message: 'API REST is unavailable while Trackarr is locked' });
}

export async function requireRestAvailable(event: H3Event, executor?: SettingsExecutor) {
  if (!mcpConfig) throw createError({ statusCode: 404, message: 'API REST is unavailable' });
  checkMcpHost(event);
  const settings = await readMcpSettings(executor);
  if (!settings.apiEnabled || settings.audience === 'off' || !settings.scopes.length) {
    throw createError({ statusCode: 404, message: 'API REST is unavailable' });
  }
  await assertMcpUnlocked(executor);
  return { config: mcpConfig, settings };
}

export async function requireMcpAvailable(event: H3Event, executor?: SettingsExecutor) {
  const state = await requireRestAvailable(event, executor);
  if (!state.settings.mcpEnabled) throw createError({ statusCode: 404, message: 'MCP is unavailable' });
  return state;
}

export async function mayUseMcp(event: H3Event, user: AuthUserState | undefined, settings: McpSettings, executor?: SettingsExecutor) {
  if (!user || user.isBanned || user.paymentPending || user.ipHold ||
      (user.reservedUntil ?? 0) > Date.now() ||
      !staffNetwork.allows(user, getClientIP(event)) || !settings.apiEnabled || settings.audience === 'off') return false;
  return settings.audience === 'members' || (
    (user.isModerator || user.isAdmin) &&
    !staffNeedsTwoFactor(user, user.totpEnabled, await isStaffTwoFactorRequired(executor))
  );
}

export async function allowedMcpScopes(
  user: AuthUserState,
  scopes: readonly McpScope[],
  executor?: SettingsExecutor,
  surface: ApiSurface = 'mcp',
) {
  if (surface === 'mcp') scopes = scopes.filter(scope => !isRestImportScope(scope));
  if (isDemoMode()) scopes = scopes.filter(scope => !scope.startsWith('shoutbox.'));
  if ((!user.isAdmin && !user.isModerator) ||
      staffNeedsTwoFactor(user, user.totpEnabled, await isStaffTwoFactorRequired(executor))) {
    return mcpScopesForRole(scopes, 'member');
  }
  return mcpScopesForRole(scopes, user.isAdmin ? 'admin' : 'moderator');
}

/** Bound unauthenticated work by IP without adding MCP limit hits to Torznab
 * or to the site's progressive blacklist. Authenticated calls have a separate
 * configurable account quota. */
export async function limitMcpEntry(event: H3Event, kind: 'transport' | 'rest' | 'oauth' | 'large-upload') {
  try {
    const maxRequests = { transport: 600, rest: 600, oauth: 60, 'large-upload': 8 }[kind];
    await rateLimit(event, { prefix: 'mcp:entry:' + kind, windowSec: 60, maxRequests });
  } catch (error) {
    const limit = error as { statusCode?: number; data?: { retryAfter?: number } };
    if (limit.statusCode === 429) setHeader(event, 'Retry-After', limit.data?.retryAfter ?? 60);
    throw error;
  }
}

export function rejectMcpToken(event: H3Event, tokenPresented = false, surface: ApiSurface = 'rest'): never {
  const challenge = mcpConfig
    ? 'Bearer resource_metadata="' + (surface === 'rest' ? mcpConfig.restMetadataUrl : mcpConfig.metadataUrl) + '"' : 'Bearer';
  setHeader(event, 'WWW-Authenticate', challenge + (tokenPresented ? ', error="invalid_token"' : ''));
  throw createError({ statusCode: 401, message: 'Integration authorization required' });
}

export async function requireMcpConnection(event: H3Event, settings: McpSettings, surface: ApiSurface = 'mcp') {
  const tokenValue = /^Bearer ([A-Za-z0-9._~-]{20,256})$/i.exec(getHeader(event, 'authorization') ?? '')?.[1];
  if (!tokenValue) rejectMcpToken(event, false, surface);
  const token = await getMcpProvider().AccessToken.find(tokenValue);
  const audience = surface === 'rest' ? mcpConfig?.restResource : mcpConfig?.resource;
  if (!token?.isValid || !token.accountId || !token.grantId || !token.clientId ||
      !audience || token.aud !== audience) rejectMcpToken(event, true, surface);

  const { mcpConnections: table } = schema;
  const [connection] = await db.select().from(table).where(and(
    eq(table.id, token.grantId), eq(table.userId, token.accountId),
    eq(table.clientId, token.clientId), eq(table.surface, surface), gt(table.expiresAt, new Date()),
  )).limit(1);
  const user = connection && await readAuthUser(connection.userId);
  if (!connection || !user || connection.sessionVersion !== user.sessionVersion ||
      !await mayUseMcp(event, user, settings)) rejectMcpToken(event, true, surface);
  if (await isMcpAccountBlocked(connection.userId)) {
    throw createError({ statusCode: 403, message: 'API REST access is blocked for this account' });
  }
  const granted = new Set(token.scope?.split(' ') ?? []);
  const enabled = settings.scopes.filter(scope => granted.has(scope) && connection.scopes.includes(scope));
  const scopes = await allowedMcpScopes(user, enabled, undefined, surface);
  return { connection, scopes };
}

export async function recordMcpUse(id: string) {
  const { mcpConnections: table } = schema;
  const now = new Date();
  await db.update(table).set({ lastUsedAt: now }).where(and(
    eq(table.id, id),
    or(isNull(table.lastUsedAt), lt(table.lastUsedAt, new Date(now.getTime() - 60000))),
  ));
}
