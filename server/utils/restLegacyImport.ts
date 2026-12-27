import { readMcpSettings } from './mcpSettings';
import { consumeMcpQuota } from './mcpQuota';
import { legacyImportOperation, legacyImportPolicy } from './restLegacyImportPolicy';

/**
 * Authorize a legacy `tk_` call after its member was checked. When API REST
 * is enabled, old CLI calls also use the shared API account budget. Upload is
 * the sole legacy write, so it consumes the extra write budget too. When API
 * REST is off, native route limits preserve the historical CLI behaviour.
 */
export async function authorizeLegacyImport(event: import('h3').H3Event, userId: string) {
  const operation = legacyImportOperation(event.method, event.path);
  if (!operation) throw createError({ statusCode: 403, message: 'This API key is not allowed on this route' });

  const settings = await readMcpSettings();
  const policy = legacyImportPolicy(settings);
  if (!policy.legacyImportEnabled) {
    throw createError({ statusCode: 403, message: 'Legacy import API is disabled' });
  }
  if (!policy.apiEnabled) return operation;

  await consumeMcpQuota(event, userId, settings);
  if (operation === 'upload') {
    await consumeMcpQuota(event, userId, {
      requestLimit: settings.writeLimit,
      windowSeconds: settings.windowSeconds,
    }, Date.now(), 'write');
  }
  return operation;
}
