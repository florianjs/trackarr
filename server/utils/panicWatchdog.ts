import { createHash } from 'crypto';
import { connect } from 'net';
import { SETTINGS_KEYS, deleteSetting, getSetting, setSetting } from './settings';
import {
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
  return createHash('sha256').update(ip.trim().toLowerCase(), 'utf8').digest('hex');
}

export async function getPanicWatchdog(): Promise<WatchdogConfig> {
  return parseWatchdog(await getSetting(SETTINGS_KEYS.PANIC_WATCHDOG));
}

export async function setPanicWatchdog(config: WatchdogConfig): Promise<void> {
  if (!isWatchdogActive(config)) {
    await deleteSetting(SETTINGS_KEYS.PANIC_WATCHDOG);
    return;
  }
  await setSetting(SETTINGS_KEYS.PANIC_WATCHDOG, JSON.stringify(config));
}

/** What the admin panel may know: never the address or its hash */
export function publicWatchdog(config: WatchdogConfig) {
  return {
    offlineMinutes: config.offlineMinutes,
    ipChange: config.ipChange,
    ipRecordedAt: config.ipRecordedAt,
  };
}
