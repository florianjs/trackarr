/**
 * Panic watchdog (dead man's switch): the server starts panic mode by itself
 * when it looks like it was taken away. A link (shared/utils/remotePanic.ts)
 * only works while someone can reach the server; these rules run on the
 * server, so they still work once it is cut off:
 *
 * - no Internet for N minutes: unplugged, or started again somewhere else
 *   without a network
 * - public address changed: started again behind another connection
 *
 * It uses the armed remote trigger (a public key): the server can encrypt by
 * itself, never decrypt.
 */

export const WATCHDOG_MIN_OFFLINE_MINUTES = 5;
export const WATCHDOG_MAX_OFFLINE_MINUTES = 1440;
export const WATCHDOG_DEFAULT_OFFLINE_MINUTES = 30;
/** Consecutive checks seeing another address before it counts as a move */
export const WATCHDOG_IP_MISMATCH_CHECKS = 3;

export interface WatchdogConfig {
  /** Minutes without Internet before encrypting; 0: rule off */
  offlineMinutes: number;
  /** Encrypt when the public address is no longer the recorded one */
  ipChange: boolean;
  /** SHA-256 of the recorded public address (hex), never the address */
  ipHash: string | null;
  /** ISO date the address was recorded */
  ipRecordedAt: string | null;
}

export const WATCHDOG_OFF: WatchdogConfig = {
  offlineMinutes: 0,
  ipChange: false,
  ipHash: null,
  ipRecordedAt: null,
};

/** 0 (off) or whole minutes within the accepted range, else null */
export function parseOfflineMinutes(value: unknown): number | null {
  if (typeof value !== 'number' || !Number.isInteger(value)) return null;
  if (value === 0) return 0;
  return value >= WATCHDOG_MIN_OFFLINE_MINUTES && value <= WATCHDOG_MAX_OFFLINE_MINUTES
    ? value
    : null;
}

/** Read the stored JSON; anything malformed turns the watchdog off */
export function parseWatchdog(raw: string | null | undefined): WatchdogConfig {
  if (!raw) return { ...WATCHDOG_OFF };
  let value: unknown;
  try {
    value = JSON.parse(raw);
  } catch {
    return { ...WATCHDOG_OFF };
  }
  if (typeof value !== 'object' || value === null) return { ...WATCHDOG_OFF };

  const { offlineMinutes, ipChange, ipHash, ipRecordedAt } = value as Record<string, unknown>;
  const hash = typeof ipHash === 'string' && /^[a-f0-9]{64}$/.test(ipHash) ? ipHash : null;
  return {
    offlineMinutes: parseOfflineMinutes(offlineMinutes) ?? 0,
    // Without a recorded address there is nothing to compare with
    ipChange: ipChange === true && hash !== null,
    ipHash: hash,
    ipRecordedAt:
      hash !== null && typeof ipRecordedAt === 'string' && !Number.isNaN(Date.parse(ipRecordedAt))
        ? ipRecordedAt
        : null,
  };
}

export function isWatchdogActive(config: WatchdogConfig): boolean {
  return config.offlineMinutes > 0 || config.ipChange;
}

/** What the watchdog remembers between two checks (lost on restart) */
export interface WatchdogMemory {
  /** Time (ms) of the first check in a row that found no Internet */
  offlineSince: number | null;
  /** Checks in a row that saw another public address */
  ipMismatches: number;
}

export const WATCHDOG_FRESH: WatchdogMemory = { offlineSince: null, ipMismatches: 0 };

export interface WatchdogObservation {
  now: number;
  /** At least one probe reached the outside */
  online: boolean;
  /** Hash of the public address seen now; null when it could not be read */
  ipHash: string | null;
}

export type WatchdogReason = 'offline' | 'ip_change';

/**
 * One check. Pure: decides from the settings, the memory and what was just
 * observed whether panic mode must start, and what to remember.
 */
export function watchdogStep(
  config: WatchdogConfig,
  memory: WatchdogMemory,
  seen: WatchdogObservation
): { memory: WatchdogMemory; fire: WatchdogReason | null } {
  if (!seen.online) {
    const offlineSince = memory.offlineSince ?? seen.now;
    const limit = config.offlineMinutes * 60_000;
    return {
      // Offline says nothing about the address: the count is kept
      memory: { offlineSince, ipMismatches: memory.ipMismatches },
      fire: config.offlineMinutes > 0 && seen.now - offlineSince >= limit ? 'offline' : null,
    };
  }

  let ipMismatches = memory.ipMismatches;
  if (config.ipChange && config.ipHash && seen.ipHash) {
    ipMismatches = seen.ipHash === config.ipHash ? 0 : ipMismatches + 1;
  }
  return {
    memory: { offlineSince: null, ipMismatches },
    // Several checks in a row: one odd answer of the address service is not a move
    fire: config.ipChange && ipMismatches >= WATCHDOG_IP_MISMATCH_CHECKS ? 'ip_change' : null,
  };
}

const IPV4_RE = /\b(?:(?:25[0-5]|2[0-4]\d|1?\d?\d)\.){3}(?:25[0-5]|2[0-4]\d|1?\d?\d)\b/;
const IPV6_RE = /(?<![0-9a-f:])(?:[0-9a-f]{1,4}:){2,7}[0-9a-f]{0,4}(?![0-9a-f:])|(?<![0-9a-f:])(?:[0-9a-f]{1,4}:){1,6}:[0-9a-f]{1,4}(?![0-9a-f:])/i;

/**
 * Public address in the answer of an "what is my address" service: a bare
 * address, or a `ip=...` line among others (Cloudflare trace format).
 */
export function extractIp(body: string): string | null {
  const text = body.slice(0, 4096);
  const line = text.split('\n').find((entry) => entry.trim().toLowerCase().startsWith('ip='));
  const candidate = (line ? line.slice(line.indexOf('=') + 1) : text).trim();
  const match = IPV4_RE.exec(candidate) ?? IPV6_RE.exec(candidate);
  return match ? match[0].toLowerCase() : null;
}

// ============================================================================
// What the server probes (PANIC_WATCHDOG_PROBES, PANIC_WATCHDOG_IP_URLS)
// ============================================================================

// "Is there an Internet": a TCP connection to well-known anycast resolvers.
// Nothing is sent. Reaching any one of them is enough.
const DEFAULT_PROBES = '1.1.1.1:443,9.9.9.9:443,8.8.8.8:443';
// "What is my public address": answers with the address the request came
// from. IPv4 literals on purpose: the same family is compared every time.
const DEFAULT_IP_URLS = 'https://1.1.1.1/cdn-cgi/trace,https://1.0.0.1/cdn-cgi/trace';

export interface ProbeTarget {
  host: string;
  port: number;
}

/**
 * `host:port` list (comma separated); malformed entries are dropped. A list
 * left empty falls back to the defaults: with nothing to probe the server
 * would look offline for ever, and the watchdog would fire.
 */
export function parseProbeTargets(raw: string | undefined): ProbeTarget[] {
  const targets = (raw || DEFAULT_PROBES)
    .split(',')
    .map((entry) => entry.trim())
    .map((entry) => {
      const separator = entry.lastIndexOf(':');
      const host = entry.slice(0, separator).replace(/^\[|\]$/g, '');
      const port = Number(entry.slice(separator + 1));
      return { host, port };
    })
    .filter(({ host, port }) => host.length > 0 && Number.isInteger(port) && port > 0 && port < 65536);
  return targets.length > 0 || !raw ? targets : parseProbeTargets(undefined);
}

/** http(s) URLs (comma separated); anything else is dropped, empty: defaults */
export function parseIpUrls(raw: string | undefined): string[] {
  const urls = (raw || DEFAULT_IP_URLS)
    .split(',')
    .map((entry) => entry.trim())
    .filter((entry) => /^https?:\/\/[^\s]+$/.test(entry));
  return urls.length > 0 || !raw ? urls : parseIpUrls(undefined);
}
