import { z } from 'zod';
import { db } from '../../db';
import { logAdminAction } from '../../utils/adminLog';
import { SecurityAlertType, sendSecurityAlert } from '../../utils/alerts';
import { getClientIP, protectEndpoint } from '../../utils/rateLimit';
import { runSealedPanic } from '../../utils/panicRun';
import {
  remoteTokenMatches,
  REMOTE_TOKEN_MAX_LENGTH,
  REMOTE_TOKEN_MIN_LENGTH,
} from '../../utils/panicEnvelope';

const bodySchema = z.object({
  token: z.string().min(REMOTE_TOKEN_MIN_LENGTH).max(REMOTE_TOKEN_MAX_LENGTH),
});

/**
 * POST /api/panic/trigger
 * Start panic mode with the token of the remote link: no session, no panic
 * password. Public on purpose (the admin may be far from any signed-in
 * device), so the token is the only key and wrong ones are counted.
 *
 * This server cannot decrypt what it encrypts here (see runSealedPanic).
 * Restore needs the panic password, as always.
 */
export default defineEventHandler(async (event) => {
  // Public endpoint: strict brute-force protection
  await protectEndpoint(event, 'auth');

  const parsed = bodySchema.safeParse(await readBody(event));
  const token = parsed.success ? parsed.data.token : null;

  // Already encrypted: the job is done. Also the answer to a retry after a
  // proxy timeout, whose token was spent by the first request. Says nothing
  // new: an encrypted site shows it on every page.
  const state = await db.query.panicState.findFirst();
  if (state?.isEncrypted) {
    return { success: true, alreadyEncrypted: true };
  }

  const remote = await db.query.panicRemote.findFirst();
  if (!token || !remote || !remoteTokenMatches(token, remote.tokenHash)) {
    // Same answer whether the trigger is armed or not
    await logAdminAction(event, null, {
      action: 'panic.remote.failed',
      summary: 'Wrong token on the remote panic trigger',
    });
    void sendSecurityAlert(SecurityAlertType.PANIC_PASSWORD_FAILURE, {
      title: 'Wrong remote panic token',
      description: 'Someone called the remote panic trigger with a wrong token',
      ip: getClientIP(event),
      endpoint: '/api/panic/trigger',
    }).catch(() => {});
    throw createError({ statusCode: 401, message: 'Invalid token' });
  }

  await runSealedPanic(remote);

  // Written after the encryption, so in clear; no session, no name
  await logAdminAction(event, null, {
    action: 'panic.encrypt.remote',
    summary: 'Panic mode started from the remote link: database encrypted',
  });
  // After the purge (the inbox was just emptied), and without the address
  void sendSecurityAlert(SecurityAlertType.PANIC_MODE, {
    title: 'Panic mode started (remote link)',
    description: 'The database was encrypted from the remote panic link. Restore it with the panic password.',
    endpoint: '/api/panic/trigger',
  }, 'encrypt').catch(() => {});

  return { success: true, alreadyEncrypted: false };
});
