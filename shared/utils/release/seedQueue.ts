import { SeedRequestError } from './seedClient';

/** Waits before trying the same item again: a restart of the site fits in */
export const RETRY_SECONDS = [5, 20, 60];
/** Items in a row lost to the connection or the server before giving up */
const MAX_OUTAGES = 3;

/** The connection dropped, timed out, or the server failed: worth another try */
export function isOutage(error: unknown): boolean {
  if (error instanceof SeedRequestError) return error.status >= 500;
  // fetch() rejects with a TypeError when the network fails
  return error instanceof TypeError || (error instanceof Error && error.name === 'TimeoutError');
}

/** Refused for the account or the whole site: the next item would fail as well */
function isRefusal(error: unknown): boolean {
  return error instanceof SeedRequestError && [401, 402, 403, 423, 429].includes(error.status);
}

/**
 * Runs a long queue one item at a time. A passing outage is waited out, a bad
 * item is reported and skipped. Throws only when going on makes no sense.
 */
export async function runQueue<T>(items: T[], action: (item: T, index: number) => Promise<void>, options: {
  signal: AbortSignal;
  onFailed: (item: T, error: unknown) => void;
  waiting: (index: number, seconds: number) => void;
  sleep?: (seconds: number, signal: AbortSignal) => Promise<void>;
}): Promise<void> {
  const { signal, onFailed, waiting, sleep = pause } = options;
  let outages = 0;
  for (const [index, item] of items.entries()) {
    for (let attempt = 0; ; attempt++) {
      signal.throwIfAborted();
      try {
        await action(item, index);
        outages = 0;
        break;
      } catch (error) {
        signal.throwIfAborted();
        const outage = isOutage(error);
        const seconds = RETRY_SECONDS[attempt];
        if (outage && seconds !== undefined) {
          waiting(index, seconds);
          await sleep(seconds, signal);
          waiting(index, 0);
          continue;
        }
        onFailed(item, error);
        outages = outage ? outages + 1 : 0;
        if (isRefusal(error) || outages >= MAX_OUTAGES) throw error;
        break;
      }
    }
  }
}

function pause(seconds: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    const abort = () => { clearTimeout(timer); reject(signal.reason); };
    const timer = setTimeout(() => {
      signal.removeEventListener('abort', abort);
      resolve();
    }, seconds * 1000);
    signal.addEventListener('abort', abort, { once: true });
  });
}
