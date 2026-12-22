export const HOUR = 3_600_000;
export const watchSorts = ['urgency', 'size', 'lastSeen', 'copies'] as const;
export type WatchSort = typeof watchSorts[number];

// Local seeders share a failure domain. Even a verified source on another
// site may belong to the same person. Only a separate restore test counts.
export type Signal = 'unknown' | 'none' | 'single' | 'multiple' | 'controlled';
export function classify(local: number | null, confirmedSites = 0, restoredCopies = 0): Signal {
  if (local === null) return 'unknown';
  if (restoredCopies > 0) return 'controlled';
  const sites = confirmedSites + Number(local > 0);
  return sites > 1 ? 'multiple' : sites === 1 ? 'single' : 'none';
}

export interface WatchSample {
  measured: number;
  history: string;
  alert: boolean;
  lastSeen: number | null;
  completed: number;
  lastCompletion: number | null;
  callUntil: number | null;
}

// UTC hour buckets: . unknown, 0 no complete source, 1 one, 2 at least two.
// A new monitoring epoch invalidates every earlier alert and outstanding call.
export function observe(previous: WatchSample | undefined, now: number, epoch: number,
  seeders: number, completed: number): WatchSample {
  const prior = previous && previous.measured >= epoch ? previous : undefined;
  const delta = prior ? Math.floor(now / HOUR) - Math.floor(prior.measured / HOUR) : 24;
  if (prior && delta <= 0) return prior;
  const history = ((prior?.history ?? '') + '.'.repeat(Math.min(delta - 1, 23)) +
    Math.min(seeders, 2)).slice(-24).padStart(24, '.');
  const alert = /[01]{3}$/.test(history) || (!!prior?.alert && delta === 1 && !history.endsWith('22'));
  return {
    measured: now, history, alert,
    lastSeen: seeders ? now : previous?.lastSeen ?? null,
    completed,
    lastCompletion: prior && delta === 1 && completed > prior.completed ? now : previous?.lastCompletion ?? null,
    callUntil: alert && prior?.callUntil && prior.callUntil > now ? prior.callUntil : null,
  };
}

export interface WatchRow {
  hash: string;
  name: string;
  size: number;
  history: string;
  alert: boolean;
  lastSeen: number | null;
  lastCompletion: number | null;
  measured: number | null;
  signal: Signal;
  copies: number;
  verifiedAt: number | null;
  calling: boolean;
}
export interface WatchPage {
  volumes?: {id:string;quota:number;used:number;rate:number;status:'ready'|'closed'|'offline'|'draining'}[] | null;
  enabled: boolean;
  fresh: boolean;
  rows: WatchRow[];
  more: boolean;
}
