import { onlineMembers } from '../utils/onlineMembers';

export default defineEventHandler(async event => {
  const { user } = await requireAuthSession(event);
  setHeader(event, 'Cache-Control', 'private, no-store');
  return onlineMembers(user.id);
});
