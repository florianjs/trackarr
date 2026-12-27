import { createHash } from 'node:crypto';
import { parseMcpSettings, type McpSettings } from '../../shared/utils/mcp';
import { getSettingFresh, setSetting, type SettingsExecutor } from './settings';

export const MCP_SETTINGS_KEY = 'mcp_settings';

/** Read uncached settings: disabling MCP must reach every request immediately. */
export async function readMcpSettings(executor?: SettingsExecutor): Promise<McpSettings> {
  return parseMcpSettings(await getSettingFresh(MCP_SETTINGS_KEY, executor));
}

export function mcpSettingsRevision(settings: McpSettings) {
  return createHash('sha256').update(JSON.stringify(settings)).digest('hex');
}

export async function saveMcpSettings(settings: McpSettings, executor?: SettingsExecutor): Promise<void> {
  await setSetting(MCP_SETTINGS_KEY, JSON.stringify(settings), executor);
}
