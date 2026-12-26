import { z } from 'zod';
import { requireAdminSession } from '../../../utils/adminAuth';
import { pluginImpact } from '../../../utils/pluginImpact';
import { validateQuery } from '../../../utils/schemas';
import { PLUGIN_IDS } from '../../../../shared/utils/sitePlugins';

const query = z.object({ id: z.enum(PLUGIN_IDS) }).strict();

/**
 * GET /api/admin/plugins/impact?id=polls
 * What turning a plugin off, or moving a launch, would change. Read only.
 */
export default defineEventHandler(async event => {
  await requireAdminSession(event);
  setHeader(event, 'Cache-Control', 'private, no-store');
  return pluginImpact(validateQuery(event, query).id);
});
