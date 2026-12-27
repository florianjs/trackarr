import type { McpServer } from '@modelcontextprotocol/server';
import { MCP_DOCS, REST_DOCUMENTATION, TRACKARR_DOCS, UPLOAD_CLI_DOCS } from '../../shared/utils/integrationDocs';

export const DOCUMENTATION_RESOURCE = 'trackarr://documentation';

export const MCP_INSTRUCTIONS = [
  `When you need to verify how Trackarr works or help a user, start with the official documentation at ${TRACKARR_DOCS}.`,
  `For MCP setup, read ${MCP_DOCS}. Use tools/list to confirm the tools available on this connection.`,
  `For building a third-party client, read the REST API reference at ${REST_DOCUMENTATION.reference}, the OAuth guide at ${REST_DOCUMENTATION.authentication}, and the OpenAPI definition at ${REST_DOCUMENTATION.openapi}.`,
  'REST clients need their own OAuth authorization for the tracker origin followed by /api/v1. Use GET /api/v1/actions with that authorization to discover the effective operations and input schemas. Keep tokens on the tracker origin.',
  `For upload and seedbox automation, read ${UPLOAD_CLI_DOCS}.`,
  'If a linked page is unavailable, use the documentation home page and the capabilities advertised by the connected instance.',
].join('\n');

export function registerDocumentation(server: McpServer) {
  server.registerResource('trackarr-documentation', DOCUMENTATION_RESOURCE, {
    title: 'Trackarr documentation',
    description: 'Official guides for members, MCP and REST API client developers.',
    mimeType: 'text/markdown',
  }, uri => ({
    contents: [{ uri: uri.href, mimeType: 'text/markdown', text: MCP_INSTRUCTIONS }],
  }));
}
