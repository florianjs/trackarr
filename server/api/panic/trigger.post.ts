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
  const parsed = bodySchema.safeParse(await readBody(event));
  const token = parsed.success ? parsed.data.token : null;

  // The token is checked before the limiter, which then only counts requests
  // that do not carry it. The limiter is per address and shared with the other
  // panic endpoints: counted first, anyone behind the same address as the
  // admin (a VPN exit, an office) could fill it and get the real link refused
  // at the one moment it is needed. 256 random bits need no limiter to stay
  // out of reach of guessing.
  const armed = token ? await db.query.panicRemote.findFirst() : undefined;
  const remote = token && armed && remoteTokenMatches(token, armed.tokenHash) ? armed : null;
  if (!remote) await protectEndpoint(event, 'auth');

  // Already encrypted: the job is done. Also the answer to a retry after a
  // proxy timeout, whose token was spent by the first request. Says nothing
  // new: an encrypted site shows it on every page.
  const state = await db.query.panicState.findFirst();
  if (state?.isEncrypted) {
    return { success: true, alreadyEncrypted: true };
  }

  // Same answer whether the trigger is armed or not
  const refuse = async (): Promise<never> => {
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
  };
  if (!remote) return refuse();

  const outcome = await runSealedPanic(remote);
  // Another request with the same link won the lock: the job is done
  if (outcome === 'already_encrypted') return { success: true, alreadyEncrypted: true };
  // Disarmed or replaced between the check above and the lock: the token
  // this request carries is not the link any more
  if (outcome === 'revoked') return refuse();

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
