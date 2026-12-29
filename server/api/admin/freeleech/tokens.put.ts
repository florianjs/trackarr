import { z } from 'zod';
import { MAX_TOKEN_HOURS } from '../../../../shared/utils/freeleechTokens';
import { requireAdminSession } from '../../../utils/adminAuth';
import { logAdminAction } from '../../../utils/adminLog';
import { validateBody } from '../../../utils/schemas';
import { SETTINGS_KEYS, setSetting } from '../../../utils/settings';

const input = z.object({ hours: z.number().int().min(1).max(MAX_TOKEN_HOURS) });

/** PUT /api/admin/freeleech/tokens: tokens already spent keep their end date */
export default defineEventHandler(async (event) => {
  const session = await requireAdminSession(event);
  const { hours } = await validateBody(event, input);
  await setSetting(SETTINGS_KEYS.FREELEECH_TOKEN_HOURS, String(hours));
  await logAdminAction(event, session.user, {
    action: 'freeleech.tokens.update',
    targetType: 'settings',
    summary: `Set freeleech tokens to last ${hours} hour${hours === 1 ? '' : 's'}`,
    metadata: { hours },
  });
  return { hours };
});
