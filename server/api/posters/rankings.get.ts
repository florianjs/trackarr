import { requireAuthSession } from '../../utils/adminAuth';
import { posterRankings } from '../../utils/homePosters';

export default defineEventHandler(async (event) => {
  await requireAuthSession(event);
  return posterRankings();
});
