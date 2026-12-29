import { memberTokens } from '../../utils/freeleechTokens';

/**
 * GET /api/freeleech/tokens
 * Current member's tokens: balance, torrents one is running on, recent history
 */
export default defineEventHandler(async (event) => {
  const { user } = await requireAuthSession(event);
  setHeader(event, 'Cache-Control', 'private, no-store');
  return memberTokens(user.id);
});
