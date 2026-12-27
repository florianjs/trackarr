import { generateKeyPairSync } from 'node:crypto';
import Provider, { errors, interactionPolicy } from 'oidc-provider';
import { MCP_CONNECTION_SECONDS, MCP_COOKIE_PATH, mcpConfig } from './config';
import { McpOAuthAdapter, queryExecutor } from './adapter';
import { MCP_SCOPES } from '../../shared/utils/mcp';
import { readMcpSettings } from '../utils/mcpSettings';

let provider: Provider | undefined;

export function getMcpProvider() {
  if (provider) return provider;
  const config = mcpConfig;
  if (!config) throw createError({ statusCode: 404, message: 'MCP is unavailable' });

  // This is an OAuth resource server integration. Tokens are opaque and
  // OpenID ID tokens are never requested. Each process can use an ephemeral key.
  const key = generateKeyPairSync('ec', { namedCurve: 'P-256' }).privateKey.export({ format: 'jwk' });
  const policy = [new interactionPolicy.Prompt(
    { name: 'consent', requestable: true },
    new interactionPolicy.Check('trackarr_consent', 'Authorize the client in Trackarr',
      ctx => !ctx.oidc.result?.consent),
  )];
  provider = new Provider(config.issuer, {
    adapter: McpOAuthAdapter,
    jwks: { keys: [{ ...key, alg: 'ES256', use: 'sig', kid: 'mcp' }] },
    clientDefaults: { id_token_signed_response_alg: 'ES256' },
    clients: config.clients.map(client => ({
      client_id: client.id,
      client_name: client.name,
      redirect_uris: client.redirectUris,
      response_types: ['code'],
      grant_types: ['authorization_code', 'refresh_token'],
      token_endpoint_auth_method: client.secret ? client.tokenAuthMethod ?? 'client_secret_basic' : 'none',
      ...(client.secret ? { client_secret: client.secret } : {}),
    })),
    clientAuthMethods: ['none', 'client_secret_basic', 'client_secret_post'],
    responseTypes: ['code'],
    scopes: ['offline_access'],
    pkce: { required: () => true },
    revokeGrantPolicy: () => true,
    // The consent grants a revocable 30-day connection. OAuth clients can
    // refresh without borrowing the site's browser session.
    issueRefreshToken: (_ctx, client) => client.grantTypeAllowed('refresh_token'),
    expiresWithSession: () => false,
    rotateRefreshToken: true,
    ttl: {
      AccessToken: 600, AuthorizationCode: 90, Interaction: 600, Session: 900,
      Grant: MCP_CONNECTION_SECONDS, RefreshToken: MCP_CONNECTION_SECONDS,
    },
    cookies: {
      keys: [config.cookieKey],
      names: { session: 'trackarr_mcp_session', interaction: 'trackarr_mcp_interaction', resume: 'trackarr_mcp_resume' },
      short: { signed: true, httpOnly: true, sameSite: 'lax' },
      long: { signed: true, httpOnly: true, sameSite: 'lax' },
    },
    interactions: {
      policy,
      url: (_ctx, interaction) => MCP_COOKIE_PATH + '?open=' + interaction.uid,
    },
    features: {
      devInteractions: { enabled: false },
      registration: { enabled: false },
      userinfo: { enabled: false },
      revocation: { enabled: true },
      resourceIndicators: {
        enabled: true,
        defaultResource: () => config.resource,
        useGrantedResource: () => true,
        getResourceServerInfo: async (_ctx, resource) => {
          const settings = await readMcpSettings(queryExecutor());
          if (!settings.apiEnabled || (resource !== config.restResource &&
              (resource !== config.resource || !settings.mcpEnabled))) throw new errors.InvalidTarget();
          return { scope: MCP_SCOPES.join(' '), audience: resource, accessTokenFormat: 'opaque' };
        },
      },
    },
    // The consent uses Trackarr's signed-in account. The provider needs only
    // this subject to issue a code. It never provides a profile endpoint.
    findAccount: async (_ctx, id) => ({ accountId: id, claims: () => ({ sub: id }) }),
    loadExistingGrant: async (ctx) => {
      const id = ctx.oidc.result?.consent?.grantId;
      return id ? provider!.Grant.find(id) : undefined;
    },
  });
  provider.proxy = true;
  return provider;
}
