import { createHmac, timingSafeEqual } from 'node:crypto';
import { and, eq, gt, sql } from 'drizzle-orm';
import type { H3Event } from 'h3';
import { errors } from 'oidc-provider';
import { z } from 'zod';
import { db, schema } from '../db';
import { PANIC_LOCK_ID } from '../utils/panic';
import { requireAuthSession, type AuthUserState } from '../utils/adminAuth';
import { CLI_IMPORT_CLIENT_ID } from './config';
import { CLI_IMPORT_SCOPES, MCP_SCOPES } from '../../shared/utils/mcp';
import { collectExpiredMcpOAuthRecords, runMcpOAuthWithin } from './adapter';
import { allowedMcpScopes, captureMcpPanicGeneration, mayUseMcp, requireRestAvailable } from './access';
import { MCP_CONNECTION_SECONDS, mcpRequestId } from './config';
import { getMcpProvider } from './provider';
import { isMcpAccountBlocked } from '../utils/mcpActivity';
import type { SettingsExecutor } from '../utils/settings';

export const mcpConsentSchema = z.strictObject({
  request: mcpRequestId,
  review: z.string().regex(/^[a-f0-9]{64}$/),
  scopes: z.array(z.enum(MCP_SCOPES)).max(MCP_SCOPES.length),
  approve: z.boolean(),
});

export async function inspectMcpConsent(event: H3Event, request: string, executor?: SettingsExecutor) {
  const { config, settings } = await requireRestAvailable(event, executor);
  const session = await requireAuthSession(event, { executor });
  const user = event.context.authUser as AuthUserState;
  if (!await mayUseMcp(event, user, settings, executor) || await isMcpAccountBlocked(session.user.id, executor)) {
    throw createError({ statusCode: 403, message: 'API access is unavailable for this account' });
  }

  const provider = getMcpProvider();
  const interaction = await provider.interactionDetails(event.node.req, event.node.res)
    .catch(error => {
      if (!(error instanceof errors.SessionNotFound)) throw error;
      throw createError({ statusCode: 410, message: 'API authorization expired' });
    });
  if (interaction.uid !== request || interaction.result) {
    throw createError({ statusCode: 410, message: 'API authorization expired' });
  }
  const indicator = interaction.params.resource;
  const resource = indicator === undefined ? config.restResource : Array.isArray(indicator) && indicator.length === 1 ? indicator[0] : indicator;
  if (resource !== config.restResource && (resource !== config.resource || !settings.mcpEnabled)) {
    throw createError({ statusCode: 404, message: 'OAuth resource is unavailable' });
  }
  const surface = resource === config.restResource ? 'rest' as const : 'mcp' as const;
  const client = config.clients.find(entry => entry.id === interaction.params.client_id);
  if (!client) throw createError({ statusCode: 400, message: 'Unknown OAuth client' });
  if (client.id === CLI_IMPORT_CLIENT_ID && resource !== config.restResource) {
    throw createError({ statusCode: 400, message: 'Trackarr upload requires the REST API resource' });
  }
  const requested = new Set(String(interaction.params.scope ?? '').split(/\s+/));
  const eligible = settings.scopes.filter(scope => requested.has(scope));
  const cliScopes = client.id === CLI_IMPORT_CLIENT_ID
    ? eligible.filter(scope => CLI_IMPORT_SCOPES.includes(scope as typeof CLI_IMPORT_SCOPES[number]))
    : eligible;
  const scopes = await allowedMcpScopes(user, cliScopes, executor, surface);
  const review = createHmac('sha256', config.cookieKey).update(JSON.stringify([
    'trackarr-oauth-consent', interaction.uid, session.id, session.user.id,
    session.loggedInAt, session.sessionVersion ?? 0,
  ])).digest('hex');
  return { provider, config, resource, surface, interaction, client, scopes, requested, session, review };
}

export async function saveMcpConsent(event: H3Event, input: z.infer<typeof mcpConsentSchema>) {
  const panicGeneration = await captureMcpPanicGeneration();
  await inspectMcpConsent(event, input.request);
  if (input.approve) await collectExpiredMcpOAuthRecords();
  return db.transaction(async tx => {
    // Order approval against panic and other submits for the same interaction.
    // The provider joins the same transaction through its adapter.
    await tx.execute(sql`select pg_advisory_xact_lock_shared(${PANIC_LOCK_ID})`);
    await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${input.request}, 82214))`);
    return runMcpOAuthWithin(tx, async () => {
      const { provider, resource, surface, client, scopes, requested, session, review } = await inspectMcpConsent(event, input.request, tx);
      if (!timingSafeEqual(Buffer.from(review, 'hex'), Buffer.from(input.review, 'hex'))) {
        throw createError({
          statusCode: 409, message: 'The browser session changed. Review the connection again.',
          data: { code: 'consent_session_changed' },
        });
      }
      const chosen = [...new Set(input.scopes)];
      if (input.approve && (!chosen.length || chosen.some(scope => !scopes.includes(scope)))) {
        throw createError({ statusCode: 400, message: 'Choose at least one requested permission' });
      }

      if (!input.approve) {
        const redirect = await provider.interactionResult(event.node.req, event.node.res, {
          error: 'access_denied',
          error_description: 'The member declined the request',
        });
        return { redirect };
      }

      const { mcpConnections: table } = schema;
      const userId = session.user.id;
      const sessionVersion = session.sessionVersion ?? 0;
      await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${userId}, 82215))`);
      const active = await tx.select({ id: table.id }).from(table).where(and(
        eq(table.userId, userId), eq(table.sessionVersion, sessionVersion),
        gt(table.expiresAt, new Date()),
      )).limit(10);
      if (active.length >= 10) throw createError({ statusCode: 409, message: 'Revoke an app connection before adding another' });

      const grant = new provider.Grant({ clientId: client.id, accountId: userId });
      grant.addResourceScope(resource, chosen);
      grant.rejectResourceScope(resource, MCP_SCOPES.filter(scope => requested.has(scope) && !chosen.includes(scope)));
      if (requested.has('offline_access')) grant.addOIDCScope('offline_access');
      const grantId = await grant.save();
      await tx.insert(table).values({
        id: grantId, userId, clientId: client.id, surface, scopes: chosen,
        sessionVersion,
        expiresAt: new Date(Date.now() + MCP_CONNECTION_SECONDS * 1000),
      });
      const redirect = await provider.interactionResult(event.node.req, event.node.res, {
        login: { accountId: userId, remember: false },
        consent: { grantId },
      });
      return { redirect };
    }, panicGeneration);
  });
}
