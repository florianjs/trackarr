import { getSiteRules } from '../utils/settings';
import { requireAuthSession } from '../utils/adminAuth';
import { sanitizeRichText } from '../utils/sanitize';
import { hasRichText } from '../../shared/utils/richText';

/**
 * GET /api/rules
 * Site rules written by the admin, for signed-in members. Null when empty.
 */
export default defineEventHandler(async (event) => {
  setHeader(event, 'Cache-Control', 'private, no-store');
  await requireAuthSession(event);
  const html = sanitizeRichText(await getSiteRules());
  return { html: hasRichText(html) ? html : null };
});
