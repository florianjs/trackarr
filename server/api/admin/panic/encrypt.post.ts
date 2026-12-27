import { asc, isNotNull } from 'drizzle-orm';
import { z } from 'zod';
import { db } from '../../../db';
import { users } from '../../../db/schema';
import { requireAdminSession } from '../../../utils/adminAuth';
import { logAdminAction } from '../../../utils/adminLog';
import { SecurityAlertType, sendSecurityAlert } from '../../../utils/alerts';
import { getClientIP, protectEndpoint } from '../../../utils/rateLimit';
import { deriveKey, generateSalt } from '../../../utils/panic';
import { encryptEverything } from '../../../utils/panicRun';
import { getSettingFresh, SETTINGS_KEYS } from '../../../utils/settings';

const bodySchema = z.object({
  confirm: z.literal('ENCRYPT_ALL_DATA'),
  panicPassword: z.string().min(1).max(256),
});

/**
 * POST /api/admin/panic/encrypt
 * Encrypt all sensitive database data
 * This is an emergency action that renders data unreadable
 */
export default defineEventHandler(async (event) => {
  const session = await requireAdminSession(event);
  await protectEndpoint(event, 'auth');

  const parsed = bodySchema.safeParse(await readBody(event));
  if (!parsed.success) {
    throw createError({
      statusCode: 400,
      message:
        'Confirmation required. Send { confirm: "ENCRYPT_ALL_DATA", panicPassword }',
    });
  }
  const { panicPassword } = parsed.data;

  // Check if already encrypted
  const currentState = await db.query.panicState.findFirst();
  if (currentState?.isEncrypted) {
    throw createError({
      statusCode: 400,
      message: 'Database is already encrypted',
    });
  }

  // The account holding the panic password hash (set once, at setup). Looked
  // up by the hash, not by "oldest admin": demoting that account must not
  // disable panic mode
  const admin = await db.query.users.findFirst({
    where: isNotNull(users.panicPasswordHash),
    orderBy: asc(users.createdAt),
  });

  if (!admin?.panicPasswordHash) {
    throw createError({
      statusCode: 400,
      message: 'No panic password configured. Cannot encrypt.',
    });
  }

  // The key must come from the password itself: the stored hash is readable
  // by anyone holding the database, so deriving from it would protect nothing.
  const isValid = await verifyPassword(admin.panicPasswordHash, panicPassword);
  if (!isValid) {
    await logAdminAction(event, session.user, {
      action: 'panic.encrypt.failed',
      summary: `${session.user.username} entered a wrong panic password (encrypt)`,
    });
    void sendSecurityAlert(SecurityAlertType.PANIC_PASSWORD_FAILURE, {
      title: 'Wrong panic password',
      description: `${session.user.username} tried to start panic mode with a wrong panic password`,
      ip: getClientIP(event),
      endpoint: '/api/admin/panic/encrypt',
    }).catch(() => {});
    throw createError({
      statusCode: 401,
      message: 'Invalid panic password',
    });
  }

  const salt = generateSalt();
  const key = await deriveKey(panicPassword, Buffer.from(salt, 'base64'));

  // One transaction, one run at a time (server/utils/panicRun.ts)
  const outcome = await encryptEverything(key, { salt });
  if (outcome !== 'encrypted') {
    throw createError({ statusCode: 400, message: 'Database is already encrypted' });
  }

  // Written after the encryption, so in clear: it names nobody but the actor
  await logAdminAction(event, session.user, {
    action: 'panic.encrypt',
    summary: 'Panic mode started: database encrypted',
  });
  // After the purge (the inbox was just emptied), and without the address
  void sendSecurityAlert(SecurityAlertType.PANIC_MODE, {
    title: 'Panic mode started',
    description: 'The database was encrypted with the panic password. Restore it from the panic page.',
    endpoint: '/api/admin/panic/encrypt',
  }, 'encrypt').catch(() => {});

  return {
    success: true,
    message: 'Database encrypted. Use panic password to restore.',
    redisPurgePending: await getSettingFresh(SETTINGS_KEYS.PANIC_REDIS_PURGE_PENDING) === 'true',
    encryptedAt: new Date().toISOString(),
  };
});
