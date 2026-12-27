import { z } from 'zod';

/** Scopes available during the read-only first MCP release. */
export const MCP_SCOPES = ['catalog.read', 'uploads.read'] as const;
export type McpScope = typeof MCP_SCOPES[number];

export const MCP_AUDIENCES = ['off', 'staff', 'members'] as const;
export type McpAudience = typeof MCP_AUDIENCES[number];

export const DEFAULT_MCP_SETTINGS = {
  audience: 'off',
  scopes: [...MCP_SCOPES],
  requestLimit: 60,
  windowSeconds: 60,
} as const satisfies McpSettings;

export const mcpSettingsSchema = z.object({
  audience: z.enum(MCP_AUDIENCES),
  scopes: z.array(z.enum(MCP_SCOPES)).max(MCP_SCOPES.length).refine(
    scopes => new Set(scopes).size === scopes.length,
    'Scopes must be unique'
  ),
  requestLimit: z.number().int().min(1).max(1000),
  windowSeconds: z.number().int().min(10).max(3600),
}).strict();

export type McpSettings = z.infer<typeof mcpSettingsSchema>;
export type McpSettingsView = { settings: McpSettings; revision: string; configured: boolean };

/** Invalid or absent settings keep MCP unavailable. */
export function parseMcpSettings(raw: string | null): McpSettings {
  if (!raw) return { ...DEFAULT_MCP_SETTINGS, scopes: [...DEFAULT_MCP_SETTINGS.scopes] };
  try {
    const parsed = mcpSettingsSchema.safeParse(JSON.parse(raw));
    return parsed.success ? parsed.data : { ...DEFAULT_MCP_SETTINGS, scopes: [...DEFAULT_MCP_SETTINGS.scopes] };
  } catch {
    return { ...DEFAULT_MCP_SETTINGS, scopes: [...DEFAULT_MCP_SETTINGS.scopes] };
  }
}
