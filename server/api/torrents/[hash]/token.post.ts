import { invalidateTrackerUsers } from '../../../tracker/client';
import { spendFreeleechToken } from '../../../utils/freeleechTokens';
import { rateLimit, RATE_LIMITS } from '../../../utils/rateLimit';
import { infoHashSchema, validateParam } from '../../../utils/schemas';

/**
 * POST /api/torrents/:hash/token
 * Spend one freeleech token: what the member downloads there stops counting
 */
export default defineEventHandler(async (event) => {
  const { user } = await requireAuthSession(event);
  await rateLimit(event, RATE_LIMITS.mutation);
  const infoHash = validateParam(event, 'hash', infoHashSchema);
  const result = await spendFreeleechToken(
    { id: user.id, isAdmin: !!user.isAdmin, isModerator: !!user.isModerator },
    infoHash
  );
  // After the commit: the tracker keeps members in memory for 30 s
  invalidateTrackerUsers();
  return result;
});
