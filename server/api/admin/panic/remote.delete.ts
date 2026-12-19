import { panicRemote } from '../../../db/schema';
import { requireAdminSession } from '../../../utils/adminAuth';
import { logAdminAction } from '../../../utils/adminLog';
import { SecurityAlertType, sendSecurityAlert } from '../../../utils/alerts';
import { withPanicLock } from '../../../utils/panicRun';
import { protectEndpoint } from '../../../utils/rateLimit';

/**
 * DELETE /api/admin/panic/remote
 * Disarm the remote panic trigger: the link stops working at once
 */
export default defineEventHandler(async (event) => {
  const session = await requireAdminSession(event);
  await protectEndpoint(event, 'admin');

  // Under the lock of panic mode: once this answers, no run started with the
  // link that was just removed can still encrypt
  const removed = await withPanicLock((tx) =>
    tx.delete(panicRemote).returning({ armedAt: panicRemote.armedAt })
  );
  const [arm] = removed;
  if (arm) {
    await logAdminAction(event, session.user, {
      action: 'panic.remote.disarm',
      summary: `${session.user.username} disarmed the remote panic trigger`,
    });
    // Someone who wants the site unprotected would start here. One alert per
    // arm removed: a second disarm within minutes is still told
    void sendSecurityAlert(SecurityAlertType.PANIC_MODE, {
      title: 'Remote panic trigger disarmed',
      description: `${session.user.username} removed the remote panic link. It no longer works.`,
      endpoint: '/api/admin/panic/remote',
    }, `remote-disarm:${arm.armedAt.getTime()}`).catch(() => {});
  }

  return { armed: false };
});
