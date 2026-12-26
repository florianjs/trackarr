import { sponsorImage } from '../../../utils/sponsor';

export default defineEventHandler(async event => {
  setHeader(event, 'Cache-Control', 'private, no-store');
  await requireAdminSession(event);
  return sponsorImage(event, 'admin-preview');
});
