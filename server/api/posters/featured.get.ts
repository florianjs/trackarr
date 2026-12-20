import { requireAuthSession } from '../../utils/adminAuth';
import { featuredPosters } from '../../utils/homePosters';
import { getAppearance } from '../../utils/settings';

export default defineEventHandler(async event => {
  await requireAuthSession(event);
  const { home } = await getAppearance();
  return featuredPosters(home);
});
