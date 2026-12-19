import { db } from '../../../db';
import { panicRemote } from '../../../db/schema';
import { requireAdminSession } from '../../../utils/adminAuth';
import { logAdminAction } from '../../../utils/adminLog';
import { SecurityAlertType, sendSecurityAlert } from '../../../utils/alerts';
import { protectEndpoint } from '../../../utils/rateLimit';

/**
 * DELETE /api/admin/panic/remote
 * Disarm the remote panic trigger: the link stops working at once
 */
export default defineEventHandler(async (event) => {
  const session = await requireAdminSession(event);
  await protectEndpoint(event, 'admin');

  const removed = await db.delete(panicRemote).returning({ id: panicRemote.id });
  if (removed.length > 0) {
    await logAdminAction(event, session.user, {
      action: 'panic.remote.disarm',
      summary: `${session.user.username} disarmed the remote panic trigger`,
    });
    // Someone who wants the site unprotected would start here
    void sendSecurityAlert(SecurityAlertType.PANIC_MODE, {
      title: 'Remote panic trigger disarmed',
      description: `${session.user.username} removed the remote panic link. It no longer works.`,
      endpoint: '/api/admin/panic/remote',
    }, 'remote-disarm').catch(() => {});
  }

  return { armed: false };
});
