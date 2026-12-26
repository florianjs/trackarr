import { getRescueGuide } from '../../utils/sitePlugins';

export default defineEventHandler(async event => {
  await requireAuthSession(event);
  setHeader(event, 'Cache-Control', 'private, no-store');
  return { guide: await getRescueGuide() };
});
