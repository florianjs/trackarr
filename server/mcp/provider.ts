import { generateKeyPairSync } from 'node:crypto';
import Provider, { errors, interactionPolicy } from 'oidc-provider';
import type { Context } from 'koa';
import { CLI_IMPORT_CLIENT_ID, DEVICE_GRANT, MCP_CONNECTION_SECONDS, MCP_COOKIE_PATH, mcpConfig } from './config';
import { McpOAuthAdapter, queryExecutor } from './adapter';
import { CLI_IMPORT_SCOPES, MCP_SCOPES } from '../../shared/utils/mcp';
import { readMcpSettings } from '../utils/mcpSettings';
import { getLocaleSource } from '../utils/localeSource';
import { getAppearance, getSiteName } from '../utils/settings';
import { buildThemeCss } from '../../shared/utils/appearance';

let provider: Provider | undefined;

type DeviceContext = Context & { oidc: { client?: { clientName?: string; clientId: string } } };

const DEVICE_LOCALES = new Set(['ar', 'de', 'en', 'es', 'fr', 'it', 'ja', 'ru', 'zh']);
const DEVICE_THEMES = new Set(['light', 'dark']);

function escapeHtml(value: unknown) {
  return String(value).replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]!);
}

function deviceCookie(ctx: DeviceContext, name: string) {
  const raw = ctx.cookies.get(name);
  if (!raw) return undefined;
  try {
    const value = JSON.parse(decodeURIComponent(raw));
    return typeof value === 'string' ? value : undefined;
  } catch {
    return raw;
  }
}

function deviceLocale(ctx: DeviceContext) {
  const saved = deviceCookie(ctx, 'trackarr_locale');
  if (saved && DEVICE_LOCALES.has(saved)) return saved;
  const match = /\b(ar|de|en|es|fr|it|ja|ru|zh)\b/i.exec(ctx.get('accept-language'));
  return match?.[1]?.toLowerCase() ?? 'en';
}

function deviceTheme(ctx: DeviceContext) {
  const saved = deviceCookie(ctx, 'trackarr_theme');
  return saved && DEVICE_THEMES.has(saved) ? saved : undefined;
}

function withoutInlineHandlers(markup: string) {
  // oidc-provider supplies the form markup. Submitting is handled by the
  // browser, so stripping handlers keeps the device pages compatible with a
  // strict script CSP without changing their server-side form action.
  return markup.replace(/\s+on[a-z0-9_-]+\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, '');
}

function deviceForm(markup: string, source: Record<string, string>) {
  const label = escapeHtml(translate(source, 'mcp.device.confirm.code'));
  const safe = withoutInlineHandlers(markup);
  return safe.replace(/<input\b(?=[^>]*\bname=(?:"user_code"|'user_code'|user_code))([^>]*)>/i, (_match, attributes) => {
    const accessible = attributes.replace(/\s+(?:placeholder|aria-label)\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, '');
    return `<input${accessible} placeholder="${label}" aria-label="${label}">`;
  });
}

function translate(source: Record<string, string>, key: string, values: Record<string, string> = {}) {
  return (source[key] ?? key).replace(/\{(\w+)\}/g, (_match, name) => values[name] ?? '');
}

async function devicePage(ctx: DeviceContext, titleKey: string, content: (source: Record<string, string>) => string) {
  const locale = deviceLocale(ctx);
  const theme = deviceTheme(ctx);
  const [source, siteName, appearance] = await Promise.all([getLocaleSource(locale), getSiteName(), getAppearance()]);
  ctx.type = 'html';
  const attribute = theme ? ` data-theme="${theme}"` : '';
  const css = `${buildThemeCss(appearance)}
    body { margin: 0; background: rgb(var(--bg)); color: rgb(var(--ink)); font: 16px/1.5 var(--font-sans), system-ui, sans-serif }
    .shell { max-width: 34rem; margin: 8vh auto; padding: 1.4rem }
    .card { border: 1px solid rgb(var(--line)); border-radius: calc(var(--room-radius, var(--radius, 12px)) + 6px); background: rgb(var(--surface)); padding: 1.5rem; box-shadow: 0 18px 48px rgb(var(--bg) / .16) }
    .brand { color: var(--site-tone, rgb(var(--ink))); font-weight: 700; margin: 0 0 1rem }
    h1 { font: 600 1.45rem/1.28 var(--display, var(--font-heading)); letter-spacing: -.025em; margin: 0 0 .75rem }
    p { color: rgb(var(--ink-2)) }
    input { box-sizing: border-box; width: 100%; padding: .8rem; border-radius: var(--control-radius, var(--radius, 9px)); border: 1px solid rgb(var(--line)); background: rgb(var(--raised)); color: rgb(var(--ink)); text-align: center; font: 700 1.25rem var(--font-mono), ui-monospace, monospace; letter-spacing: .08em; text-transform: uppercase }
    .device-actions { display: grid; gap: .65rem; margin-top: 1rem }
    .device-actions button { width: 100%; padding: .8rem; border: 1px solid transparent; border-radius: var(--control-radius, var(--radius, 9px)); background: var(--site-tone, rgb(var(--ink))); color: rgb(var(--bg)); font-weight: 700; cursor: pointer }
    .device-actions .secondary { background: transparent; border-color: rgb(var(--line)); color: rgb(var(--ink)) }
    .quiet { font-size: .9rem; color: rgb(var(--ink-2)) }
    code { font: inherit }
    @media (max-width: 480px) { .shell { margin: 4vh auto; padding: 1rem } .card { padding: 1.25rem } }
  `;
  ctx.body = `<!doctype html><html lang="${locale}" dir="${locale === 'ar' ? 'rtl' : 'ltr'}"${attribute}><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${escapeHtml(translate(source, titleKey))}</title><style>${css}</style></head><body><main class="shell"><section class="card"><p class="brand">${escapeHtml(siteName)}</p>${content(source)}</section></main></body></html>`;
}

async function deviceCodeInputSource(ctx: DeviceContext, form: string, _out?: unknown, error?: Error) {
  await devicePage(ctx, 'mcp.device.input.title', source => {
    const body = error ? translate(source, 'mcp.device.input.error') : translate(source, 'mcp.device.input.body');
    return `<h1>${escapeHtml(translate(source, 'mcp.device.input.title'))}</h1><p>${escapeHtml(body)}</p>${deviceForm(form, source)}<div class="device-actions"><button type="submit" form="op.deviceInputForm">${escapeHtml(translate(source, 'mcp.device.input.submit'))}</button></div><p class="quiet">${escapeHtml(translate(source, 'mcp.device.input.hint'))}</p>`;
  });
}

async function deviceCodeConfirmSource(ctx: DeviceContext, form: string, client: { clientName?: string; clientId: string }, _deviceInfo: unknown, userCode: string) {
  const name = client.clientName || client.clientId;
  await devicePage(ctx, 'mcp.device.confirm.title', source => `<h1>${escapeHtml(translate(source, 'mcp.device.confirm.title'))}</h1><p>${escapeHtml(translate(source, 'mcp.device.confirm.body', { name }))}</p><p>${escapeHtml(translate(source, 'mcp.device.confirm.match'))}</p><input value="${escapeHtml(userCode)}" readonly aria-label="${escapeHtml(translate(source, 'mcp.device.confirm.code'))}">${deviceForm(form, source)}<div class="device-actions"><button autofocus type="submit" form="op.deviceConfirmForm">${escapeHtml(translate(source, 'mcp.device.confirm.submit'))}</button><button class="secondary" type="submit" form="op.deviceConfirmForm" value="yes" name="abort">${escapeHtml(translate(source, 'mcp.device.confirm.abort'))}</button></div>`);
}

async function deviceSuccessSource(ctx: DeviceContext) {
  const name = ctx.oidc.client?.clientName || ctx.oidc.client?.clientId || CLI_IMPORT_CLIENT_ID;
  await devicePage(ctx, 'mcp.device.success.title', source => `<h1>${escapeHtml(translate(source, 'mcp.device.success.title'))}</h1><p>${escapeHtml(translate(source, 'mcp.device.success.body', { name }))}</p>`);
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
        defaultResource: () => config.restResource,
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
