import { sql } from 'drizzle-orm';
import { z } from 'zod';
import { requireAdminSession } from '../../../utils/adminAuth';
import { changedKeys, describeFields, logAdminAction } from '../../../utils/adminLog';
import { validateBody } from '../../../utils/schemas';
import { mcpSettingsSchema } from '../../../../shared/utils/mcp';
import { mcpSettingsRevision, readMcpSettings, saveMcpSettings } from '../../../utils/mcpSettings';
import { mcpConfig } from '../../../mcp/config';
import { db } from '../../../db';
import { checkPanic } from '../../../utils/sitePlugins';

/** PUT /api/admin/mcp */
export default defineEventHandler(async event => {
  const { user } = await requireAdminSession(event);
  const { settings: next, revision } = await validateBody(event, z.strictObject({
    settings: mcpSettingsSchema, revision: z.string().regex(/^[a-f0-9]{64}$/),
  }));
  if (!next.apiEnabled) next.mcpEnabled = false;
  if (next.apiEnabled && (next.audience === 'off' || !next.scopes.length)) {
    throw createError({ statusCode: 400, message: 'Select an API audience and at least one scope' });
  }

  const before = await db.transaction(async tx => {
    await checkPanic(tx);
    await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended('mcp_settings', 82216))`);
    const previous = await readMcpSettings(tx);
    if (revision !== mcpSettingsRevision(previous)) {
      throw createError({ statusCode: 409, message: 'MCP settings were changed by another administrator' });
    }
    await saveMcpSettings(next, tx);
    return previous;
  });

  await logAdminAction(event, user, {
    action: 'settings.mcp.update',
    targetType: 'settings',
    summary: describeFields('Updated API REST settings', changedKeys(before, next)),
    metadata: {
      audience: next.audience,
      apiEnabled: next.apiEnabled,
      mcpEnabled: next.mcpEnabled,
      legacyImportEnabled: next.legacyImportEnabled,
      scopeCount: next.scopes.length,
      requestLimit: next.requestLimit,
      writeLimit: next.writeLimit,
      windowSeconds: next.windowSeconds,
      enableLogging: next.enableLogging,
    },
  });
  return {
    settings: next, revision: mcpSettingsRevision(next), configured: !!mcpConfig,
    endpoint: mcpConfig?.resource ?? null, restEndpoint: mcpConfig?.restResource ?? null,
  };
});
