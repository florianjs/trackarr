import { requireAdminSession } from '../../../utils/adminAuth';
import { logAdminAction } from '../../../utils/adminLog';
import { clearSecurityAlerts } from '../../../utils/alerts';

/**
 * DELETE /api/admin/security/alerts
 * Clear the alert list (webhooks already received theirs)
 */
export default defineEventHandler(async (event) => {
  const session = await requireAdminSession(event);
  await clearSecurityAlerts();
  // Emptying the inbox is itself worth a trace: it is what an intruder would do
  await logAdminAction(event, session.user, {
    action: 'security.alerts.clear',
    targetType: 'settings',
    summary: 'Cleared the security alert inbox',
  });
  return { success: true };
});
