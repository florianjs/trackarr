import { z } from 'zod';
import { requireAdminSession } from '../../../utils/adminAuth';
import { logAdminAction } from '../../../utils/adminLog';
import { validateBody } from '../../../utils/schemas';
import { setSetting, SETTINGS_KEYS } from '../../../utils/settings';

const schema = z.object({ paused: z.boolean() });

export default defineEventHandler(async event => {
  const session = await requireAdminSession(event);
  const { paused } = await validateBody(event, schema);
  await setSetting(SETTINGS_KEYS.ARTWORK_ENRICHMENT_PAUSED, String(paused));
  await logAdminAction(event, session.user, {
    action: 'settings.artwork_enrichment.scan_pause',
    targetType: 'settings',
    summary: paused ? 'Paused artwork enrichment scans' : 'Resumed artwork enrichment scans',
    metadata: { paused },
  });
  return { paused };
});
