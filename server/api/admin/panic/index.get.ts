import { db } from '../../../db';
import { requireAdminSession } from '../../../utils/adminAuth';
import { getPanicWatchdog, publicWatchdog } from '../../../utils/panicWatchdog';

/**
 * GET /api/admin/panic
 * Get current panic/encryption state, whether the remote trigger is armed,
 * and the rules of the watchdog
 */
export default defineEventHandler(async (event) => {
  await requireAdminSession(event);

  const [state, remote, watchdog] = await Promise.all([
    db.query.panicState.findFirst(),
    db.query.panicRemote.findFirst({ columns: { armedAt: true } }),
    getPanicWatchdog(),
  ]);

  return {
    isEncrypted: state?.isEncrypted ?? false,
    encryptedAt: state?.encryptedAt ?? null,
    remote: { armed: Boolean(remote), armedAt: remote?.armedAt ?? null },
    watchdog: publicWatchdog(watchdog),
  };
});
