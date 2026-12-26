import { requireAdminSession } from '../../../utils/adminAuth';
import { getArtworkScanStatus } from '../../../utils/artworkEnrichment';

/** Operational state only; settings and provider credentials stay on their own endpoint. */
export default defineEventHandler(async event => {
  await requireAdminSession(event);
  return getArtworkScanStatus();
});
