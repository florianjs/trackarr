import { db } from '../db';
import { evaluateMemberQuests } from '../utils/quests';

export default defineEventHandler(async event => {
  const { user } = await requireAuthSession(event);
  const result = await db.transaction(tx => evaluateMemberQuests(tx, user.id));
  setHeader(event, 'Cache-Control', 'private, no-store');
  return result;
});
