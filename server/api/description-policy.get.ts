import { requireAuthSession } from '../utils/adminAuth';
import { getDescriptionPolicy } from '../utils/settings';

/**
 * GET /api/description-policy
 * What the browser lets through when it renders a description (members only)
 */
export default defineEventHandler(async (event) => {
  await requireAuthSession(event);
  return getDescriptionPolicy();
});
