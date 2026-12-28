import { createHash } from 'node:crypto';
import { inArray } from 'drizzle-orm';
import { db, schema } from '../db';
import { mcpSettingsSchema, parseMcpSettings, REST_READ_ONLY_SCOPES, type McpScope, type McpSettings } from '../../shared/utils/mcp';
import { setSetting, type SettingsExecutor } from './settings';

export const MCP_SETTINGS_KEY = 'mcp_settings';
const MCP_IMPORT_SETTINGS_KEY = 'mcp_import_settings';
const readOnlyScopes = new Set<McpScope>(REST_READ_ONLY_SCOPES);
const importSettingsSchema = mcpSettingsSchema.pick({ legacyImportEnabled: true, writeLimit: true }).extend({
  scopes: mcpSettingsSchema.shape.scopes.refine(scopes => scopes.every(scope => !readOnlyScopes.has(scope))),
});

/** Read uncached settings: disabling MCP must reach every request immediately. */
export async function readMcpSettings(executor: SettingsExecutor = db): Promise<McpSettings> {
  const { settings } = schema;
  const rows = await executor.select({ key: settings.key, value: settings.value }).from(settings)
    .where(inArray(settings.key, [MCP_SETTINGS_KEY, MCP_IMPORT_SETTINGS_KEY]));
  const previous = parseMcpSettings(rows.find(row => row.key === MCP_SETTINGS_KEY)?.value ?? null);
  const extension = rows.find(row => row.key === MCP_IMPORT_SETTINGS_KEY)?.value;
  if (extension === undefined) return previous;

  const scopes = previous.scopes.filter(scope => readOnlyScopes.has(scope));
  try {
    const parsed = importSettingsSchema.safeParse(JSON.parse(extension));
    if (parsed.success) return { ...previous, ...parsed.data, scopes: [...scopes, ...parsed.data.scopes] };
  } catch { /* Invalid import settings leave import access disabled. */ }
  return { ...previous, legacyImportEnabled: false, scopes };
}

export function mcpSettingsRevision(settings: McpSettings) {
  return createHash('sha256').update(JSON.stringify({ ...settings, scopes: [...settings.scopes].sort() })).digest('hex');
}

export async function saveMcpSettings(settings: McpSettings, executor: SettingsExecutor): Promise<void> {
  const { scopes, legacyImportEnabled, writeLimit, ...policy } = settings;
  // Keep the original policy readable and writable by read-only REST builds.
  await setSetting(MCP_SETTINGS_KEY, JSON.stringify({ ...policy, scopes: scopes.filter(scope => readOnlyScopes.has(scope)) }), executor);
  await setSetting(MCP_IMPORT_SETTINGS_KEY, JSON.stringify({
    legacyImportEnabled, writeLimit, scopes: scopes.filter(scope => !readOnlyScopes.has(scope)),
  }), executor);
}
