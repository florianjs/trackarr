import { db } from '../../../db';
import { requireAdminSession } from '../../../utils/adminAuth';
import { logAdminAction } from '../../../utils/adminLog';
import { isDemoMode } from '../../../utils/demo';
import { rateLimit, RATE_LIMITS } from '../../../utils/rateLimit';
import { validateBody } from '../../../utils/schemas';
import { partners, federationDisabled } from '../../../federation/protocol';
import { changePairing, pairingSchema } from '../../../federation/pairing';

export default defineEventHandler(async event => {
  const session = await requireAdminSession(event);
  if (isDemoMode()) throw createError({ statusCode: 404 });
  await rateLimit(event, RATE_LIMITS.mutation);
  const change = await validateBody(event, pairingSchema);
  if (change.action !== 'cancel' && federationDisabled()) throw createError({ statusCode: 403 });
  const success = await changePairing(db, useRuntimeConfig().appSecret,
    change.action === 'cancel' ? [] : partners(), change);
  await logAdminAction(event, session.user, {
    action: 'federation.' + change.action, targetType: 'federation',
    targetId: change.action === 'invite' ? 'new' : change.id.slice(0, 12),
    summary: success ? 'Pairing updated' : 'Pairing refused', metadata: { success },
  });
  if (!success) throw createError({ statusCode: 409, message: 'Check the pairing details' });
  return { success };
});
