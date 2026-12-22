import { z } from 'zod';
import { db } from '../../../db';
import { requireAdminSession } from '../../../utils/adminAuth';
import { logAdminAction } from '../../../utils/adminLog';
import { validateBody } from '../../../utils/schemas';
import { panicState } from '../../../db/schema';
import { publicationEpoch } from '../../../federation/canary';
import { withPanicLock } from '../../../utils/panicRun';
import { SETTINGS_KEYS, forgetSetting, setSetting } from '../../../utils/settings';
import {
  CANARY_MAX_DAYS,
  CANARY_MAX_STATEMENT,
  CANARY_MIN_DAYS,
  canaryExpiresAt,
  type WarrantCanary,
} from '../../../../shared/utils/canary';

const canarySchema = z.object({
  statement: z.string().max(CANARY_MAX_STATEMENT).refine((text) => text.trim().length > 0),
  validDays: z.number().int().min(CANARY_MIN_DAYS).max(CANARY_MAX_DAYS),
});

/**
 * PUT /api/admin/canary
 * Publish the warrant canary, or renew it: the statement is dated now and
 * stands for `validDays`. Renewing is a deliberate act, never automatic.
 */
export default defineEventHandler(async (event) => {
  const session = await requireAdminSession(event);
  const body = await validateBody(event, canarySchema);

  // Panic mode stops the canary (server/utils/panicRun.ts): it must not come
  // back while the emergency lasts
  const state = await db.query.panicState.findFirst();
  if (state?.isEncrypted) {
    throw createError({
      statusCode: 400,
      message: 'Database is encrypted: restore it before publishing a canary',
    });
  }

  const canary: WarrantCanary = {
    // Kept as written: one changed space breaks a PGP signature
    statement: body.statement,
    publishedAt: new Date().toISOString(),
    validDays: body.validDays,
  };
  // Written under the lock of panic mode, with the state read again: a run
  // that started meanwhile removes the canary, and this must not bring it back
  const published = await withPanicLock(async (tx) => {
    const [now] = await tx.select({ isEncrypted: panicState.isEncrypted }).from(panicState).limit(1);
    if (now?.isEncrypted) return false;
    const epoch = await publicationEpoch(tx);
    await setSetting(SETTINGS_KEYS.WARRANT_CANARY, JSON.stringify({ ...canary, epoch }), tx);
    return true;
  });
  forgetSetting(SETTINGS_KEYS.WARRANT_CANARY);
  if (!published) {
    throw createError({
      statusCode: 400,
      message: 'Database is encrypted: restore it before publishing a canary',
    });
  }

  await logAdminAction(event, session.user, {
    action: 'canary.publish',
    targetType: 'settings',
    summary: `Published the warrant canary (valid ${canary.validDays} days)`,
    metadata: { validDays: canary.validDays },
  });

  return {
    status: 'valid' as const,
    statement: canary.statement,
    publishedAt: canary.publishedAt,
    expiresAt: canaryExpiresAt(canary).toISOString(),
    validDays: canary.validDays,
  };
});
