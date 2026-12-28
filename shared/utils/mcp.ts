import { z } from 'zod';

export const CLI_IMPORT_SCOPES = ['import.prepare', 'import.match', 'import.download', 'import.metadata', 'uploads.create'] as const;
export const CLI_IMPORT_CLIENT_ID = 'trackarr:upload-cli';
export const REST_READ_ONLY_SCOPES = ['catalog.read', 'catalog.download', 'uploads.read'] as const;

export function isRestImportScope(scope: string) {
  return scope.startsWith('import.');
}

export const MCP_GROUPS = [
  { id: 'releases', scopes: [...REST_READ_ONLY_SCOPES, 'uploads.create', 'uploads.edit', 'catalog.comment', 'watchlist.read', 'watchlist.write'] },
  { id: 'import', scopes: ['import.prepare', 'import.match', 'import.download', 'import.metadata'] },
  { id: 'community', scopes: ['forum.read', 'forum.topic.create', 'forum.reply.create', 'forum.edit', 'community.report'] },
  { id: 'messages', scopes: ['messages.read', 'messages.send', 'shoutbox.read', 'shoutbox.write'] },
  { id: 'account', scopes: ['account.read', 'account.edit'] },
  { id: 'moderation', scopes: ['moderation.forum', 'moderation.releases', 'moderation.reports'] },
  { id: 'administration', scopes: ['admin.forum', 'admin.tracker.read', 'admin.tracker.write'] },
] as const;

export type McpScope = typeof MCP_GROUPS[number]['scopes'][number];
export const MCP_SCOPES: McpScope[] = MCP_GROUPS.flatMap(group => [...group.scopes]);
export const MCP_AUDIENCES = ['off', 'staff', 'members'] as const;
export type McpAudience = typeof MCP_AUDIENCES[number];

export function getMcpScopeRole(scope: string): 'admin' | 'moderator' | 'member' {
  if (scope.startsWith('admin.')) return 'admin';
  if (scope.startsWith('moderation.')) return 'moderator';
  return 'member';
}

export function mcpScopesForRole(scopes: readonly McpScope[], role: 'member' | 'moderator' | 'admin') {
  return scopes.filter(scope => {
    const required = getMcpScopeRole(scope);
    return required === 'member' || role === 'admin' || (required === 'moderator' && role === 'moderator');
  });
}

export const DEFAULT_MCP_SETTINGS = {
  apiEnabled: false,
  mcpEnabled: false,
  legacyImportEnabled: true,
  audience: 'off',
  scopes: ['catalog.read', 'uploads.read'],
  requestLimit: 60,
  writeLimit: 20,
  windowSeconds: 60,
  enableLogging: false,
} as const satisfies McpSettings;

export const mcpSettingsSchema = z.strictObject({
  apiEnabled: z.boolean().default(false),
  mcpEnabled: z.boolean().default(false),
  legacyImportEnabled: z.boolean().default(true),
  audience: z.enum(MCP_AUDIENCES),
  scopes: z.array(z.enum(MCP_SCOPES)).max(MCP_SCOPES.length).refine(
    scopes => new Set(scopes).size === scopes.length,
    'Scopes must be unique'
  ),
  requestLimit: z.number().int().min(1).max(1000),
  writeLimit: z.number().int().min(1).max(500).default(20),
  windowSeconds: z.number().int().min(10).max(3600),
  enableLogging: z.boolean().default(false),
});

export type McpSettings = z.infer<typeof mcpSettingsSchema>;
export type McpSettingsView = {
  settings: McpSettings; revision: string; configured: boolean; endpoint: string | null; restEndpoint: string | null;
  clients: { id: string; name: string }[];
};

export function parseMcpSettings(raw: string | null): McpSettings {
  if (raw) {
    try {
      const parsed = mcpSettingsSchema.safeParse(JSON.parse(raw));
      if (parsed.success) return parsed.data;
    } catch { /* Invalid settings keep the integration off. */ }
  }
  return { ...DEFAULT_MCP_SETTINGS, scopes: [...DEFAULT_MCP_SETTINGS.scopes] };
}
