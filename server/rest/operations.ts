import { z } from 'zod';
import { getMcpRelease, listMcpUploads, searchMcpCatalog } from '../utils/mcpCatalog';
import type { RestOperationInvoker } from './invoke';
export type { RestOperationInvoker } from './invoke';
import { appendReleaseOperations } from './releaseOperations';
import { appendForumOperations } from './forumOperations';
import { appendMemberOperations } from './memberOperations';
import { appendStaffOperations } from './staffOperations';
import { appendImportOperations } from './importOperations';
import type { ApiSurface } from '../mcp/access';

export type RestOperationKind = 'read' | 'write';
export type RestOperationAnnotations = {
  readOnlyHint: boolean;
  destructiveHint: boolean;
  idempotentHint?: boolean;
  openWorldHint: boolean;
};
export interface RestOperation {
  description: string;
  inputSchema: z.ZodType;
  annotations: RestOperationAnnotations;
  kind: RestOperationKind;
  resourceOnly?: true;
  run(input: unknown): Promise<unknown>;
}
export type RestOperationMap = Map<string, RestOperation>;
export type AddRestOperation = <Schema extends z.ZodType>(
  name: string,
  operation: Omit<RestOperation, 'kind' | 'inputSchema' | 'run'> & {
    inputSchema: Schema;
    run(input: z.output<Schema>): Promise<unknown>;
  },
) => void;

const read: RestOperationAnnotations = { readOnlyHint: true, destructiveHint: false, openWorldHint: false };
const pagination = {
  limit: z.number().int().min(1).max(25).default(10),
  offset: z.number().int().min(0).max(500).default(0),
};
const hash = z.string().regex(/^[a-fA-F0-9]{40}$/).transform(value => value.toLowerCase());

function operationMap() {
  const operations: RestOperationMap = new Map();
  const add: AddRestOperation = (name, operation) => {
    if (operations.has(name)) throw new Error(`Duplicate REST operation: ${name}`);
    operations.set(name, {
      ...operation,
      kind: operation.annotations.readOnlyHint ? 'read' : 'write',
      async run(input: unknown) {
        const parsed = operation.inputSchema.safeParse(input);
        if (!parsed.success) throw createError({ statusCode: 400, message: 'Invalid API operation input' });
        return operation.run(parsed.data);
      },
    });
  };
  return { operations, add };
}

/** Protocol-neutral operation registry for REST and MCP adapters. */
export function createRestOperations(
  scopes: readonly string[],
  userId: string,
  origin: string,
  invoke: RestOperationInvoker,
  surface: ApiSurface = 'rest',
): RestOperationMap {
  const { operations, add } = operationMap();
  const hasScope = (scope: string) => scopes.includes(scope);
  const withLink = <T extends { infoHash: string }>(release: T) => ({
    ...release, url: new URL('/torrents/' + release.infoHash, origin).href,
  });

  if (hasScope('catalog.read')) {
    add('search_catalog', {
      description: 'Search approved, active releases by name or BitTorrent v1 info hash.',
      inputSchema: z.strictObject({ query: z.string().trim().min(1).max(120), ...pagination }), annotations: read,
      run: async ({ query, limit, offset }) => (await searchMcpCatalog(query, limit, offset)).map(withLink),
    });
    add('get_release', {
      description: 'Read one approved, active release by BitTorrent v1 info hash.',
      inputSchema: z.strictObject({ infoHash: hash }), annotations: read,
      run: async ({ infoHash }) => {
        const release = await getMcpRelease(infoHash);
        return release ? withLink(release) : null;
      },
    });
  }
  if (hasScope('uploads.read')) add('list_my_uploads', {
    description: 'List releases published by the authenticated account, including its pending releases.',
    inputSchema: z.strictObject(pagination), annotations: read,
    run: async ({ limit, offset }) => (await listMcpUploads(userId, limit, offset)).map(withLink),
  });
  if (hasScope('catalog.download')) add('get_release_download_link', {
    description: 'Get an authenticated browser download link for an approved release.',
    inputSchema: z.strictObject({ infoHash: hash }), annotations: read,
    run: async ({ infoHash }) => {
      const release = await getMcpRelease(infoHash);
      return release ? { ...withLink(release), downloadUrl: new URL('/api/torrents/' + release.infoHash + '/download', origin).href } : null;
    },
  });

  appendReleaseOperations(add, hasScope, invoke);
  appendForumOperations(add, hasScope, invoke);
  appendMemberOperations(add, hasScope, invoke, userId);
  appendStaffOperations(add, hasScope, invoke);
  if (surface === 'rest') appendImportOperations(add, hasScope, invoke, origin);
  return operations;
}
