import { createHash } from 'node:crypto';
import { inArray } from 'drizzle-orm';
import { z } from 'zod';
import { db, schema } from '../db';
import { CLI_IMPORT_SCOPES, isRestImportScope, mcpSettingsSchema, parseMcpSettings, REST_READ_ONLY_SCOPES, type McpScope, type McpSettings } from '../../shared/utils/mcp';
import { setSetting, type SettingsExecutor } from './settings';

export const MCP_SETTINGS_KEY = 'mcp_settings';
const MCP_IMPORT_SETTINGS_KEY = 'mcp_import_settings';
const MCP_EXTENSION_SETTINGS_KEY = 'mcp_extension_settings';
const readOnlyScopes = new Set<McpScope>(REST_READ_ONLY_SCOPES);
const importScopes = new Set<string>([...CLI_IMPORT_SCOPES, 'uploads.create']);
const importSettingsSchema = mcpSettingsSchema.pick({ legacyImportEnabled: true, writeLimit: true }).extend({
  scopes: mcpSettingsSchema.shape.scopes.refine(scopes => scopes.every(scope => importScopes.has(scope))),
});
const extensionSettingsSchema = z.strictObject({
  mcpEnabled: z.boolean().default(false),
  scopes: mcpSettingsSchema.shape.scopes.refine(scopes => scopes.every(scope => !readOnlyScopes.has(scope) && !importScopes.has(scope))),
});

/** Read uncached settings: disabling MCP must reach every request immediately. */
export async function readMcpSettings(executor: SettingsExecutor = db): Promise<McpSettings> {
  const { settings } = schema;
  const rows = await executor.select({ key: settings.key, value: settings.value }).from(settings)
    .where(inArray(settings.key, [MCP_SETTINGS_KEY, MCP_IMPORT_SETTINGS_KEY, MCP_EXTENSION_SETTINGS_KEY]));
  const previous = parseMcpSettings(rows.find(row => row.key === MCP_SETTINGS_KEY)?.value ?? null);
  const extension = rows.find(row => row.key === MCP_IMPORT_SETTINGS_KEY)?.value;
  const mcpExtension = rows.find(row => row.key === MCP_EXTENSION_SETTINGS_KEY)?.value;

  const scopes = previous.scopes.filter(scope => readOnlyScopes.has(scope));
  let importPolicy: Pick<McpSettings, 'legacyImportEnabled' | 'writeLimit' | 'scopes'> = {
    legacyImportEnabled: previous.legacyImportEnabled,
    writeLimit: previous.writeLimit,
    // Installations saved before the import extension retain their existing
    // import scopes until an administrator changes the settings.
    scopes: extension === undefined ? previous.scopes.filter(scope => importScopes.has(scope)) : [],
  };
  if (extension !== undefined) {
    try {
      const parsed = importSettingsSchema.safeParse(JSON.parse(extension));
      if (parsed.success) importPolicy = parsed.data;
      else importPolicy = { legacyImportEnabled: false, writeLimit: previous.writeLimit, scopes: [] };
    } catch {
      // A present but malformed import extension must not preserve a
      // previously allowed legacy importer.
      importPolicy = { legacyImportEnabled: false, writeLimit: previous.writeLimit, scopes: [] };
    }
  }
  let mcpPolicy: { mcpEnabled: boolean; scopes: McpScope[] } = { mcpEnabled: false, scopes: [] };
  if (mcpExtension !== undefined) {
    try {
      const parsed = extensionSettingsSchema.safeParse(JSON.parse(mcpExtension));
      if (parsed.success) mcpPolicy = parsed.data;
    } catch { /* Invalid MCP settings keep the endpoint disabled. */ }
  }
  return {
    ...previous,
    ...importPolicy,
    mcpEnabled: mcpPolicy.mcpEnabled,
    scopes: [...scopes, ...importPolicy.scopes, ...mcpPolicy.scopes],
  };
}

export function mcpSettingsRevision(settings: McpSettings) {
  return createHash('sha256').update(JSON.stringify({ ...settings, scopes: [...settings.scopes].sort() })).digest('hex');
}

export async function saveMcpSettings(settings: McpSettings, executor: SettingsExecutor): Promise<void> {
  const { scopes, legacyImportEnabled, writeLimit, mcpEnabled: _mcpEnabled, ...policy } = settings;
  // Keep the original policy readable and writable by read-only REST builds.
  await setSetting(MCP_SETTINGS_KEY, JSON.stringify({ ...policy, scopes: scopes.filter(scope => readOnlyScopes.has(scope)) }), executor);
  await setSetting(MCP_IMPORT_SETTINGS_KEY, JSON.stringify({
    legacyImportEnabled, writeLimit, scopes: scopes.filter(scope => importScopes.has(scope)),
  }), executor);
  await setSetting(MCP_EXTENSION_SETTINGS_KEY, JSON.stringify({
    mcpEnabled: settings.mcpEnabled,
    scopes: scopes.filter(scope => !readOnlyScopes.has(scope) && !importScopes.has(scope)),
  }), executor);
}
