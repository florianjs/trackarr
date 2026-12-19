import { db, schema } from '../db';
import { logAdminAction } from '../utils/adminLog';
import { SecurityAlertType, sendSecurityAlert } from '../utils/alerts';
import { runSealedPanic } from '../utils/panicRun';
import {
  detectPublicIp,
  getPanicWatchdog,
  hashIp,
  probeOnline,
  readPanicWatchdog,
} from '../utils/panicWatchdog';
import {
  WATCHDOG_FRESH,
  isWatchdogActive,
  watchdogRuleStands,
  watchdogStep,
  type WatchdogMemory,
  type WatchdogReason,
} from '../../shared/utils/panicWatchdog';

const REASONS: Record<WatchdogReason, string> = {
  offline: 'the server had no Internet for the configured delay',
  ip_change: 'the public address of the server changed',
};

/** Seconds between two checks (PANIC_WATCHDOG_INTERVAL_SECONDS, 5 to 3600) */
function intervalMs(): number {
  const seconds = Number(process.env.PANIC_WATCHDOG_INTERVAL_SECONDS);
  return (Number.isFinite(seconds) && seconds >= 5 && seconds <= 3600 ? seconds : 60) * 1000;
}

/**
 * Panic watchdog (dead man's switch): starts panic mode when the server lost
 * the Internet for too long or answers from another public address, i.e. when
 * nobody can reach it to press a button any more. Off unless an admin turned
 * a rule on, and only while the remote trigger is armed (it holds the public
 * key the run needs).
 *
 * Every app node checks its own connection: no shared claim, the run itself
 * is serialized by the panic advisory lock.
 */
export default defineNitroPlugin(() => {
  const INTERVAL = intervalMs();
  let memory: WatchdogMemory = { ...WATCHDOG_FRESH };
  let running = false;

  const run = async () => {
    if (running) return;
    running = true;
    try {
      const config = await getPanicWatchdog();
      if (!isWatchdogActive(config)) {
        memory = { ...WATCHDOG_FRESH };
        return;
      }
      // Not armed: nothing to encrypt with. Already encrypted: nothing to do.
      const remote = await db.query.panicRemote.findFirst();
      const [panic] = await db.select().from(schema.panicState).limit(1);
      if (!remote || panic?.isEncrypted) {
        memory = { ...WATCHDOG_FRESH };
        return;
      }

      const online = await probeOnline();
      const ip = online && config.ipChange ? await detectPublicIp() : null;
      const step = watchdogStep(config, memory, {
        now: Date.now(),
        online,
        ipHash: ip ? hashIp(ip) : null,
      });
      memory = step.memory;
      if (!step.fire) return;

      const reason = step.fire;
      console.warn(`[Panic watchdog] ${REASONS[reason]}: starting panic mode`);
      // The probes above took seconds. Under the lock of panic mode, the arm
      // must still be the one read before them and the rule must still stand:
      // an admin who disarmed or changed the rules meanwhile is obeyed.
      const outcome = await runSealedPanic(remote, async (tx) =>
        watchdogRuleStands(await readPanicWatchdog(tx), config, reason)
      );
      memory = { ...WATCHDOG_FRESH };
      if (outcome !== 'encrypted') {
        console.warn(`[Panic watchdog] Not started (${outcome}): the trigger or its rules changed meanwhile`);
        return;
      }

      // Written after the encryption, so in clear; nobody acted
      await logAdminAction(null, null, {
        action: 'panic.encrypt.watchdog',
        summary: `Panic mode started by the watchdog: ${REASONS[reason]}`,
        metadata: { reason },
      });
      // Reaches the webhooks only if the server still has a way out
      void sendSecurityAlert(SecurityAlertType.PANIC_MODE, {
        title: 'Panic mode started (watchdog)',
        description: `The database was encrypted by the panic watchdog: ${REASONS[reason]}. Restore it with the panic password.`,
        endpoint: 'panic-watchdog',
      }, 'encrypt').catch(() => {});
    } catch (err) {
      console.error('[Panic watchdog] Check failed:', err);
    } finally {
      running = false;
    }
  };

  setTimeout(run, Math.min(INTERVAL, 30_000));
  setInterval(run, INTERVAL);
});
