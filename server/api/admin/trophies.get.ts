import { requireAdminSession } from '../../utils/adminAuth';
import { trophyCatalogue } from '../../utils/trophies';

export default defineEventHandler(async event => {
  await requireAdminSession(event);
  return trophyCatalogue(true);
});
