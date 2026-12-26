import { z } from 'zod';
import { requireAdminSession } from '../../../utils/adminAuth';
import { logAdminAction } from '../../../utils/adminLog';
import { setArtworkEnrichmentPaused } from '../../../utils/artworkEnrichment';
import { validateBody } from '../../../utils/schemas';

const schema = z.object({ paused: z.boolean() });

export default defineEventHandler(async event => {
  const session = await requireAdminSession(event);
  const { paused } = await validateBody(event, schema);
  const status = await setArtworkEnrichmentPaused(paused);
  await logAdminAction(event, session.user, {
    action: 'settings.artwork_enrichment.scan_pause',
    targetType: 'settings',
    summary: paused ? 'Paused artwork enrichment scans' : 'Resumed artwork enrichment scans',
    metadata: { paused },
  });
  return status;
});
