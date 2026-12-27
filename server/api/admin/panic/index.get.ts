import { db } from '../../../db';
import { requireAdminSession } from '../../../utils/adminAuth';
import { getPanicWatchdog, publicWatchdog } from '../../../utils/panicWatchdog';
import { getSettingFresh, SETTINGS_KEYS } from '../../../utils/settings';

/**
 * GET /api/admin/panic
 * Get current panic/encryption state, whether the remote trigger is armed,
 * and the rules of the watchdog
 */
export default defineEventHandler(async (event) => {
  await requireAdminSession(event);

  const [state, remote, watchdog, redisPurgePending] = await Promise.all([
    db.query.panicState.findFirst(),
    db.query.panicRemote.findFirst({ columns: { armedAt: true } }),
    getPanicWatchdog(),
    getSettingFresh(SETTINGS_KEYS.PANIC_REDIS_PURGE_PENDING),
  ]);

  return {
    isEncrypted: state?.isEncrypted ?? false,
    encryptedAt: state?.encryptedAt ?? null,
    redisPurgePending: redisPurgePending === 'true',
    remote: { armed: Boolean(remote), armedAt: remote?.armedAt ?? null },
    watchdog: publicWatchdog(watchdog),
  };
});
