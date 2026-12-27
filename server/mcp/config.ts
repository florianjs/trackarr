import { z } from 'zod';
import { readOptionalSecret } from '../utils/secrets';
import { MCP_SCOPES } from '../../shared/utils/mcp';

export const MCP_PATH = '/mcp';
export const REST_PATH = '/api/v1';
export const MCP_ISSUER_PATH = '/mcp/oauth';
export const MCP_RESOURCE_METADATA_PATH = '/.well-known/oauth-protected-resource/mcp';
export const REST_RESOURCE_METADATA_PATH = '/.well-known/oauth-protected-resource/api/v1';
export const MCP_SERVER_METADATA_PATH = '/.well-known/oauth-authorization-server/mcp/oauth';
export const MCP_CONSENT_PATH = '/integrations/mcp/consent';
export const MCP_COOKIE_PATH = '/api/mcp/consent';
export const MCP_CONNECTION_SECONDS = 30 * 86400;
export const mcpRequestId = z.string().regex(/^[A-Za-z0-9_-]{20,128}$/);

function safeUrl(value: string) {
  try {
    const url = new URL(value);
    return !url.username && !url.password && !url.hash && (
      url.protocol === 'https:' ||
      (url.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname))
    );
  } catch {
    return false;
  }
}

const clientSchema = z.strictObject({
  id: z.string().regex(/^[A-Za-z0-9._-]{1,80}$/),
  name: z.string().trim().min(1).max(80),
  redirectUris: z.array(z.string().max(2048).refine(safeUrl)).min(1).max(4),
  secret: z.string().min(24).max(256).optional(),
  tokenAuthMethod: z.enum(['client_secret_basic', 'client_secret_post']).optional(),
}).refine(client => !client.tokenAuthMethod || client.secret);

const envSchema = z.strictObject({
  origin: z.string().refine(value => safeUrl(value) && new URL(value).origin === value),
  cookieKey: z.string().min(32),
  clients: z.array(clientSchema).min(1).max(16)
    .refine(clients => new Set(clients.map(client => client.id)).size === clients.length),
});
const configured = (() => {
  try {
    const values = envSchema.safeParse({
      origin: process.env.MCP_ORIGIN,
      cookieKey: readOptionalSecret('MCP_OAUTH_COOKIE_KEY'),
      clients: JSON.parse(readOptionalSecret('MCP_OAUTH_CLIENTS') ?? '[]'),
    });
    if (values.success) {
      const { origin, clients, cookieKey } = values.data;
      return {
        origin,
        host: new URL(origin).host,
        issuer: origin + MCP_ISSUER_PATH,
        resource: origin + MCP_PATH,
        metadataUrl: origin + MCP_RESOURCE_METADATA_PATH,
        restResource: origin + REST_PATH,
        restMetadataUrl: origin + REST_RESOURCE_METADATA_PATH,
        cookieKey,
        clients,
      };
    }
  } catch {
    // Unconfigured installations keep the integration unavailable.
  }
  return null;
})();

export const mcpConfig = configured;

export function oauthMetadata() {
  if (!mcpConfig) return null;
  const { issuer } = mcpConfig;
  return {
    issuer,
    authorization_endpoint: issuer + '/auth',
    token_endpoint: issuer + '/token',
    revocation_endpoint: issuer + '/token/revocation',
    response_types_supported: ['code'],
    grant_types_supported: ['authorization_code', 'refresh_token'],
    token_endpoint_auth_methods_supported: ['none', 'client_secret_basic', 'client_secret_post'],
    code_challenge_methods_supported: ['S256'],
    scopes_supported: [...MCP_SCOPES, 'offline_access'],
    authorization_response_iss_parameter_supported: true,
  };
}
