import { z } from 'zod';
import { requireAdminSession } from '../../../utils/adminAuth';
import { logAdminAction } from '../../../utils/adminLog';
import { SecurityAlertType, sendSecurityAlert } from '../../../utils/alerts';
import { protectEndpoint } from '../../../utils/rateLimit';
import { validateBody } from '../../../utils/schemas';
import {
  detectPublicIp,
  getPanicWatchdog,
  hashIp,
  probeOnline,
  publicWatchdog,
  setPanicWatchdog,
} from '../../../utils/panicWatchdog';
import {
  WATCHDOG_MAX_OFFLINE_MINUTES,
  WATCHDOG_MIN_OFFLINE_MINUTES,
  type WatchdogConfig,
} from '../../../../shared/utils/panicWatchdog';

const watchdogSchema = z.object({
  // 0 turns the rule off
  offlineMinutes: z
    .number()
    .int()
    .refine((n) => n === 0 || (n >= WATCHDOG_MIN_OFFLINE_MINUTES && n <= WATCHDOG_MAX_OFFLINE_MINUTES)),
  ipChange: z.boolean(),
  // Take the address the server has now as the new reference
  recordIp: z.boolean().optional(),
});

/**
 * PUT /api/admin/panic/watchdog
 * Rules of the panic watchdog: encrypt after N minutes without Internet,
 * encrypt when the public address changes. A rule is refused when it would
 * fire right away (no Internet now, address unreadable).
 */
export default defineEventHandler(async (event) => {
  const session = await requireAdminSession(event);
  await protectEndpoint(event, 'admin');
  const body = await validateBody(event, watchdogSchema);

  const current = await getPanicWatchdog();

  if (body.offlineMinutes > 0 && !(await probeOnline())) {
    throw createError({
      statusCode: 400,
      message:
        'The server cannot reach the Internet right now (connection checks failed): this rule would encrypt the site. Check outgoing connections first.',
    });
  }

  let ipHash: string | null = null;
  let ipRecordedAt: string | null = null;
  if (body.ipChange) {
    // Read on every save, also when the recorded address is kept: a rule that
    // cannot be checked, or that already sees another address, would be saved
    // only to encrypt the site a few checks later
    const ip = await detectPublicIp();
    if (!ip) {
      throw createError({
        statusCode: 400,
        message: 'Could not read the public address of the server: this rule cannot be turned on.',
      });
    }
    const seen = hashIp(ip);
    if (current.ipHash && !body.recordIp) {
      if (seen !== current.ipHash) {
        throw createError({
          statusCode: 400,
          message:
            'The server no longer answers from the recorded address: this rule would encrypt the site. Record the current address instead.',
        });
      }
      ({ ipHash, ipRecordedAt } = current);
    } else {
      ipHash = seen;
      ipRecordedAt = new Date().toISOString();
    }
  }

  const config: WatchdogConfig = {
    offlineMinutes: body.offlineMinutes,
    ipChange: body.ipChange,
    ipHash,
    ipRecordedAt,
  };
  await setPanicWatchdog(config);

  const summary = [
    config.offlineMinutes > 0 ? `no Internet for ${config.offlineMinutes} min` : null,
    config.ipChange ? 'public address change' : null,
  ].filter((rule): rule is string => rule !== null);
  await logAdminAction(event, session.user, {
    action: 'panic.watchdog.update',
    targetType: 'settings',
    summary: `${session.user.username} set the panic watchdog: ${summary.join(', ') || 'off'}`,
    metadata: { offlineMinutes: config.offlineMinutes, ipChange: config.ipChange },
  });
  // Turning it on lets an outage encrypt the site; turning it off is what
  // someone who wants the site unprotected would do. One alert per change.
  void sendSecurityAlert(SecurityAlertType.PANIC_MODE, {
    title: 'Panic watchdog changed',
    description: `${session.user.username} set the panic watchdog: ${summary.join(', ') || 'off'}`,
    endpoint: '/api/admin/panic/watchdog',
  }, `watchdog:${Date.now()}`).catch(() => {});

  return publicWatchdog(config);
});
