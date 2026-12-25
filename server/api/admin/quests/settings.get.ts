import { requireAdminSession } from '../../../utils/adminAuth';
import { getQuestSettings } from '../../../utils/quests';

export default defineEventHandler(async event => {
  await requireAdminSession(event);
  return getQuestSettings();
});
