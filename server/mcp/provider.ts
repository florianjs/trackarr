import { generateKeyPairSync } from 'node:crypto';
import Provider, { errors, interactionPolicy } from 'oidc-provider';
import type { Context } from 'koa';
import { CLI_IMPORT_CLIENT_ID, DEVICE_GRANT, MCP_CONNECTION_SECONDS, MCP_COOKIE_PATH, mcpConfig } from './config';
import { McpOAuthAdapter, queryExecutor } from './adapter';
import { CLI_IMPORT_SCOPES, MCP_SCOPES } from '../../shared/utils/mcp';
import { readMcpSettings } from '../utils/mcpSettings';
import { getLocaleSource } from '../utils/localeSource';
import { getSiteName } from '../utils/settings';

let provider: Provider | undefined;

type DeviceContext = Context & { oidc: { client?: { clientName?: string; clientId: string } } };

function escapeHtml(value: unknown) {
  return String(value).replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]!);
}

function deviceLocale(ctx: DeviceContext) {
  const match = /\b(ar|de|en|es|fr|it|ja|ru|zh)\b/i.exec(ctx.get('accept-language'));
  return match?.[1]?.toLowerCase() ?? 'en';
}

function translate(source: Record<string, string>, key: string, values: Record<string, string> = {}) {
  return (source[key] ?? key).replace(/\{(\w+)\}/g, (_match, name) => values[name] ?? '');
}

async function devicePage(ctx: DeviceContext, titleKey: string, content: string) {
  const locale = deviceLocale(ctx);
  const [source, siteName] = await Promise.all([getLocaleSource(locale), getSiteName()]);
  ctx.type = 'html';
  ctx.body = `<!doctype html><html lang="${locale}" dir="${locale === 'ar' ? 'rtl' : 'ltr'}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${escapeHtml(translate(source, titleKey))}</title><style>body{margin:0;background:#101820;color:#ecf4f6;font:16px/1.5 system-ui,sans-serif}.shell{max-width:34rem;margin:8vh auto;padding:1.4rem}.card{border:1px solid #314653;border-radius:1rem;background:#172630;padding:1.5rem}.brand{color:#56dec7;font-weight:700;margin:0 0 1rem}h1{font-size:1.45rem;margin:0 0 .75rem}p{color:#bfd0d8}input{box-sizing:border-box;width:100%;padding:.8rem;border-radius:.55rem;border:1px solid #49616d;background:#0d171e;color:inherit;text-align:center;font:700 1.25rem ui-monospace,monospace;letter-spacing:.08em;text-transform:uppercase}button{margin-top:1rem;width:100%;padding:.8rem;border:0;border-radius:.55rem;background:#56dec7;color:#062724;font-weight:700;cursor:pointer}.quiet{font-size:.9rem;color:#9eb2bc}code{font:inherit}</style></head><body><main class="shell"><section class="card"><p class="brand">${escapeHtml(siteName)}</p>${content}</section></main></body></html>`;
}

async function deviceCodeInputSource(ctx: DeviceContext, form: string, _out?: unknown, error?: Error) {
  const source = await getLocaleSource(deviceLocale(ctx));
  const body = error ? translate(source, 'mcp.device.input.error') : translate(source, 'mcp.device.input.body');
  await devicePage(ctx, 'mcp.device.input.title', `<h1>${escapeHtml(translate(source, 'mcp.device.input.title'))}</h1><p>${escapeHtml(body)}</p>${form}<button type="submit" form="op.deviceInputForm">${escapeHtml(translate(source, 'mcp.device.input.submit'))}</button><p class="quiet">${escapeHtml(translate(source, 'mcp.device.input.hint'))}</p>`);
}

async function deviceCodeConfirmSource(ctx: DeviceContext, form: string, client: { clientName?: string; clientId: string }, _deviceInfo: unknown, userCode: string) {
  const source = await getLocaleSource(deviceLocale(ctx));
  const name = client.clientName || client.clientId;
  await devicePage(ctx, 'mcp.device.confirm.title', `<h1>${escapeHtml(translate(source, 'mcp.device.confirm.title'))}</h1><p>${escapeHtml(translate(source, 'mcp.device.confirm.body', { name }))}</p><p>${escapeHtml(translate(source, 'mcp.device.confirm.match'))}</p><input value="${escapeHtml(userCode)}" readonly aria-label="${escapeHtml(translate(source, 'mcp.device.confirm.code'))}">${form}<button autofocus type="submit" form="op.deviceConfirmForm">${escapeHtml(translate(source, 'mcp.device.confirm.submit'))}</button><button type="submit" form="op.deviceConfirmForm" value="yes" name="abort" style="background:transparent;color:#bfd0d8">${escapeHtml(translate(source, 'mcp.device.confirm.abort'))}</button>`);
}

async function deviceSuccessSource(ctx: DeviceContext) {
  const source = await getLocaleSource(deviceLocale(ctx));
  const name = ctx.oidc.client?.clientName || ctx.oidc.client?.clientId || CLI_IMPORT_CLIENT_ID;
  await devicePage(ctx, 'mcp.device.success.title', `<h1>${escapeHtml(translate(source, 'mcp.device.success.title'))}</h1><p>${escapeHtml(translate(source, 'mcp.device.success.body', { name }))}</p>`);
}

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
      // oidc-provider validates registered response types even though the
      // device grant never uses a browser redirect response.
      response_types: ['code'],
      grant_types: 'device' in client && client.device ? [DEVICE_GRANT, 'refresh_token'] : ['authorization_code', 'refresh_token'],
      ...('device' in client && client.device ? { scope: client.scope } : {}),
      token_endpoint_auth_method: 'secret' in client && client.secret ? client.tokenAuthMethod ?? 'client_secret_basic' : 'none',
      ...('secret' in client && client.secret ? { client_secret: client.secret } : {}),
    })),
    clientAuthMethods: ['none', 'client_secret_basic', 'client_secret_post'],
    responseTypes: ['code'],
    scopes: [...MCP_SCOPES, 'offline_access'],
    pkce: { required: () => true },
    revokeGrantPolicy: () => true,
    // The consent grants a revocable 30-day connection. OAuth clients can
    // refresh without borrowing the site's browser session.
    issueRefreshToken: (_ctx, client) => client.grantTypeAllowed('refresh_token'),
    expiresWithSession: () => false,
    rotateRefreshToken: true,
    ttl: {
      AccessToken: 600, AuthorizationCode: 90, DeviceCode: 600, Interaction: 600, Session: 900,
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
      deviceFlow: {
        enabled: true,
        userCodeInputSource: deviceCodeInputSource,
        userCodeConfirmSource: deviceCodeConfirmSource,
        successSource: deviceSuccessSource,
      },
      resourceIndicators: {
        enabled: true,
        defaultResource: () => config.resource,
        useGrantedResource: () => true,
        getResourceServerInfo: async (ctx, resource) => {
          const clientId = (ctx as { oidc?: { client?: { clientId?: string } } }).oidc?.client?.clientId;
          if (clientId === CLI_IMPORT_CLIENT_ID && resource !== config.restResource) throw new errors.InvalidTarget();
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
