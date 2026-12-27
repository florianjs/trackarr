import metadata from '../../package.json' with { type: 'json' };

export const TRACKARR_DOCS = metadata.homepage.replace(/\/+$/, '');
export const TRACKARR_REPOSITORY = metadata.repository.url.replace(/^git\+/, '').replace(/\.git$/, '');
export const MCP_DOCS = TRACKARR_DOCS + '/integrations/mcp.html';
export const REST_API_DOCS = TRACKARR_DOCS + '/reference/rest-v1.html';
export const REST_AUTH_DOCS = TRACKARR_DOCS + '/integrations/rest-auth.html';
export const REST_OPENAPI = TRACKARR_DOCS + '/openapi/rest-v1.yaml';
export const UPLOAD_CLI_DOCS = TRACKARR_DOCS + '/integrations/rest-cli.html';

export const REST_DOCUMENTATION = {
  reference: REST_API_DOCS,
  authentication: REST_AUTH_DOCS,
  openapi: REST_OPENAPI,
} as const;
