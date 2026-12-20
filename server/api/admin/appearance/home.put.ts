import { z } from 'zod';
import { requireAdminSession } from '../../../utils/adminAuth';
import { logAdminAction } from '../../../utils/adminLog';
import { validateBody } from '../../../utils/schemas';
import { getAppearance, setAppearance, setSetting } from '../../../utils/settings';
import { homeSchema } from '../../../../shared/utils/appearance';

const request = z.object({ home: homeSchema, publish: z.boolean() });

export default defineEventHandler(async (event) => {
  const { user } = await requireAdminSession(event);
  const { home, publish } = await validateBody(event, request);
  await setSetting('home_draft_' + home.design, JSON.stringify(home));
  if (publish) await setAppearance({ ...await getAppearance(), home });
  await logAdminAction(event, user, {
    action: publish ? 'appearance.home.publish' : 'appearance.home.draft',
    targetType: 'settings',
    targetId: home.design,
    summary: (publish ? 'Published home design ' : 'Saved home draft ') + home.design,
  });
  return home;
});
