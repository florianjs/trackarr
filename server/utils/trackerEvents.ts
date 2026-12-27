/**
 * Abuse reported by the tracker service (tracker/src/events.rs), turned into
 * admin alerts. Pure mapping, so it can be tested without Redis. The `ip` of
 * an event is the hashed address: raw addresses stay in the tracker.
 */

import { SecurityAlertType } from './alerts';

export type TrackerAbuseEvent =
  | { kind: 'blocked_client'; ip: string; failures: number; at: number }
  | {
      kind: 'impossible_upload';
      ip: string;
      user_id: string;
      info_hash: string;
      claimed: number;
      at: number;
    }
  | {
      kind: 'oversized_upload';
      ip: string;
      user_id: string;
      info_hash: string;
      credited: number;
      size: number;
      /** Leechers of other members at that announce */
      leechers: number;
      at: number;
    };

const KINDS = new Set<string>(['blocked_client', 'impossible_upload', 'oversized_upload']);

export interface TrackerAlert {
  type: SecurityAlertType;
  title: string;
  description: string;
  ip: string;
  details?: Record<string, unknown>;
  /** Cooldown subject: one alert per client or user every few minutes */
  subject: string;
}

function gib(bytes: number): string {
  return `${(bytes / 1024 ** 3).toFixed(1)} GiB`;
}

/** Size in the unit that reads best: a 1 KiB torrent is not "0.0 GiB" */
function size(bytes: number): string {
  const units = ['B', 'KiB', 'MiB', 'GiB', 'TiB'];
  let value = bytes;
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024;
    unit++;
  }
  return `${unit === 0 ? value : value.toFixed(1)} ${units[unit]}`;
}

export function parseTrackerEvent(raw: string, panicCutoff?: number): TrackerAbuseEvent | null {
  try {
    const event = JSON.parse(raw) as TrackerAbuseEvent;
    if (!KINDS.has(event?.kind)) return null;
    if (panicCutoff !== undefined && (!Number.isSafeInteger(event.at) || event.at <= panicCutoff)) return null;
    return event;
  } catch {
    return null;
  }
}

export function trackerEventAlert(
  event: TrackerAbuseEvent,
  username?: string | null
): TrackerAlert {
  if (event.kind === 'blocked_client') {
    return {
      type: SecurityAlertType.BRUTE_FORCE_DETECTED,
      title: 'Tracker: client refused after failed lookups',
      description: `${event.failures} invalid passkeys or unknown torrents in one minute: refused without database access for the rest of the minute`,
      ip: event.ip,
      subject: `tracker:${event.ip}`,
    };
  }
  if (event.kind === 'oversized_upload') {
    return {
      type: SecurityAlertType.RATIO_CHEAT_SUSPECTED,
      title: 'Tracker: upload larger than the swarm could take',
      description: `${username ?? event.user_id} was credited ${size(event.credited)} in one announce on a ${size(event.size)} torrent with ${event.leechers} leecher(s) of other members. The credit was kept: check the account (a busy new torrent can trigger this honestly).`,
      ip: event.ip,
      details: {
        userId: event.user_id,
        username,
        infoHash: event.info_hash,
        creditedBytes: event.credited,
        torrentBytes: event.size,
        leechers: event.leechers,
      },
      subject: `cheat:${event.user_id}`,
    };
  }
  return {
    type: SecurityAlertType.RATIO_CHEAT_SUSPECTED,
    title: 'Tracker: impossible upload claimed',
    description: `${username ?? event.user_id} claimed ${gib(event.claimed)} since the previous announce, more than the elapsed time allows: credit was capped. Possible ratio cheat.`,
    ip: event.ip,
    details: { userId: event.user_id, username, infoHash: event.info_hash, claimedBytes: event.claimed },
    subject: `cheat:${event.user_id}`,
  };
}
