import { z } from 'zod';
import { db } from '../../../db';
import { panicRemote, panicState } from '../../../db/schema';
import { requireAdminSession } from '../../../utils/adminAuth';
import { logAdminAction } from '../../../utils/adminLog';
import { SecurityAlertType, sendSecurityAlert } from '../../../utils/alerts';
import { getClientIP, protectEndpoint } from '../../../utils/rateLimit';
import { checkPanicPassword } from '../../../utils/panicPassword';
import { withPanicLock } from '../../../utils/panicRun';
import {
  createEnvelope,
  generateRemoteToken,
  hashRemoteToken,
} from '../../../utils/panicEnvelope';

const bodySchema = z.object({
  panicPassword: z.string().min(1).max(256),
});

/**
 * POST /api/admin/panic/remote
 * Arm the remote panic trigger, or replace it (new link, the old one dies).
 * The panic password is needed once, here: it protects the private key that
 * will give the data back. The token is returned once and never stored.
 */
export default defineEventHandler(async (event) => {
  const session = await requireAdminSession(event);
  await protectEndpoint(event, 'auth');

  const parsed = bodySchema.safeParse(await readBody(event));
  if (!parsed.success) {
    throw createError({ statusCode: 400, message: 'Panic password is required' });
  }
  const { panicPassword } = parsed.data;

  const state = await db.query.panicState.findFirst();
  if (state?.isEncrypted) {
    throw createError({
      statusCode: 400,
      message: 'Database is encrypted: restore it first',
    });
  }

  const isValid = await checkPanicPassword(panicPassword);
  if (isValid === null) {
    throw createError({
      statusCode: 400,
      message: 'No panic password configured. Cannot arm the remote trigger.',
    });
  }
  if (!isValid) {
    await logAdminAction(event, session.user, {
      action: 'panic.remote.arm_failed',
      summary: `${session.user.username} entered a wrong panic password (remote trigger)`,
    });
    void sendSecurityAlert(SecurityAlertType.PANIC_PASSWORD_FAILURE, {
      title: 'Wrong panic password',
      description: `${session.user.username} tried to arm the remote panic trigger with a wrong panic password`,
      ip: getClientIP(event),
      endpoint: '/api/admin/panic/remote',
    }).catch(() => {});
    throw createError({ statusCode: 401, message: 'Invalid panic password' });
  }

  const envelope = await createEnvelope(panicPassword);
  const token = generateRemoteToken();
  const armedAt = new Date();
  const row = {
    tokenHash: hashRemoteToken(token),
    publicKey: envelope.publicKey,
    sealedPrivateKey: envelope.sealedPrivateKey,
    salt: envelope.salt,
    armedAt,
  };
  // Under the lock of panic mode, with the state read again: a run that
  // started while the password was being checked must not be followed by a
  // new arm that would outlive the restore
  const stored = await withPanicLock(async (tx) => {
    const [now] = await tx.select({ isEncrypted: panicState.isEncrypted }).from(panicState).limit(1);
    if (now?.isEncrypted) return false;
    await tx
      .insert(panicRemote)
      .values({ id: 'singleton', ...row })
      .onConflictDoUpdate({ target: panicRemote.id, set: row });
    return true;
  });
  if (!stored) {
    throw createError({
      statusCode: 400,
      message: 'Database is encrypted: restore it first',
    });
  }

  await logAdminAction(event, session.user, {
    action: 'panic.remote.arm',
    summary: `${session.user.username} armed the remote panic trigger (new link)`,
  });
  // Arming gives whoever holds the link the power to take the site down:
  // every admin should know it happened, each time (one alert per arm)
  void sendSecurityAlert(SecurityAlertType.PANIC_MODE, {
    title: 'Remote panic trigger armed',
    description: `${session.user.username} created a new remote panic link. Any earlier link stopped working.`,
    endpoint: '/api/admin/panic/remote',
  }, `remote-arm:${armedAt.getTime()}`).catch(() => {});

  return { armed: true, armedAt: armedAt.toISOString(), token };
});
