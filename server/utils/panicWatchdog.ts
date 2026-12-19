import { createHash } from 'crypto';
import { connect } from 'net';
import { withPanicLock } from './panicRun';
import {
  SETTINGS_KEYS,
  deleteSetting,
  forgetSetting,
  getSetting,
  getSettingFresh,
  setSetting,
  type SettingsExecutor,
} from './settings';
import {
  canonicalIp,
  extractIp,
  isWatchdogActive,
  parseIpUrls,
  parseProbeTargets,
  parseWatchdog,
  type ProbeTarget,
  type WatchdogConfig,
} from '../../shared/utils/panicWatchdog';

/**
 * Panic watchdog: what the server can observe about its own connection.
 * The rules themselves are in shared/utils/panicWatchdog.ts.
 */

const TIMEOUT_MS = 5_000;

function reachable({ host, port }: ProbeTarget): Promise<boolean> {
  return new Promise((resolve) => {
    const socket = connect({ host, port });
    const done = (ok: boolean) => {
      socket.destroy();
      resolve(ok);
    };
    socket.setTimeout(TIMEOUT_MS, () => done(false));
    socket.once('connect', () => done(true));
    socket.once('error', () => done(false));
  });
}

/** True when at least one probe target accepts a connection */
export async function probeOnline(): Promise<boolean> {
  const targets = parseProbeTargets(process.env.PANIC_WATCHDOG_PROBES);
  const results = await Promise.all(targets.map(reachable));
  return results.some(Boolean);
}

/** Public address of this server as seen from outside, or null */
export async function detectPublicIp(): Promise<string | null> {
  for (const url of parseIpUrls(process.env.PANIC_WATCHDOG_IP_URLS)) {
    try {
      const response = await fetch(url, {
        signal: AbortSignal.timeout(TIMEOUT_MS),
        redirect: 'error',
      });
      if (!response.ok) continue;
      const ip = extractIp(await response.text());
      if (ip) return ip;
    } catch {
      // Next service
    }
  }
  return null;
}

/**
 * Only the hash of the recorded address is kept and compared: the admin API
 * never returns the address of the origin server (it may sit behind a proxy).
 */
export function hashIp(ip: string): string {
  // One spelling per address: `2001:db8::1` and `2001:0db8:0:0:0:0:0:1` are
  // the same place and must not read as a move
  const address = canonicalIp(ip) ?? ip.trim().toLowerCase();
  return createHash('sha256').update(address, 'utf8').digest('hex');
}

export async function getPanicWatchdog(): Promise<WatchdogConfig> {
  return parseWatchdog(await getSetting(SETTINGS_KEYS.PANIC_WATCHDOG));
}

/** The rules as the database holds them now, for a decision made under the panic lock */
export async function readPanicWatchdog(executor: SettingsExecutor): Promise<WatchdogConfig> {
  return parseWatchdog(await getSettingFresh(SETTINGS_KEYS.PANIC_WATCHDOG, executor));
}

/**
 * Written under the lock of panic mode: once this returns, a watchdog check
 * that was in flight with the old rules can no longer encrypt (it reads them
 * again under the same lock).
 */
export async function setPanicWatchdog(config: WatchdogConfig): Promise<void> {
  await withPanicLock(async (tx) => {
    if (isWatchdogActive(config)) {
      await setSetting(SETTINGS_KEYS.PANIC_WATCHDOG, JSON.stringify(config), tx);
    } else {
      await deleteSetting(SETTINGS_KEYS.PANIC_WATCHDOG, tx);
    }
  });
  forgetSetting(SETTINGS_KEYS.PANIC_WATCHDOG);
}

/** What the admin panel may know: never the address or its hash */
export function publicWatchdog(config: WatchdogConfig) {
  return {
    offlineMinutes: config.offlineMinutes,
    ipChange: config.ipChange,
    ipRecordedAt: config.ipRecordedAt,
  };
}
