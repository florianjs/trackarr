import { describe, expect, it, vi } from 'vitest';
import { SeedRequestError } from '../shared/utils/release/seedClient';
import { RETRY_SECONDS, isOutage, runQueue } from '../shared/utils/release/seedQueue';

const offline = () => new TypeError('Failed to fetch');
function run(action: (item: number) => Promise<void>, controller = new AbortController(), items = [1, 2, 3, 4, 5]) {
  const failed: number[] = [];
  const sleep = vi.fn(async () => {});
  const done = runQueue(items, action, { signal: controller.signal, sleep, waiting: () => {}, onFailed: (item) => failed.push(item) });
  return { done, failed, sleep };
}

describe('bulk publication queue', () => {
  it('tells an outage from a refused or unreadable file', () => {
    expect([offline(), new DOMException('', 'TimeoutError'), new SeedRequestError(502)].map(isOutage)).toEqual([true, true, true]);
    expect([new SeedRequestError(409), new Error('Source changed'), new DOMException('', 'NotReadableError')].map(isOutage)).toEqual([false, false, false]);
  });

  it('waits out an outage and loses nothing', async () => {
    const seen: number[] = [];
    let down = 2;
    const { done, failed, sleep } = run(async (item) => {
      if (item === 2 && down-- > 0) throw offline();
      seen.push(item);
    });
    await done;
    expect(seen).toEqual([1, 2, 3, 4, 5]);
    expect(failed).toEqual([]);
    expect(sleep.mock.calls.map((call) => (call as unknown[])[0])).toEqual(RETRY_SECONDS.slice(0, 2));
  });

  it('skips a bad file at once', async () => {
    const { done, failed, sleep } = run(async (item) => {
      if (item === 2) throw new SeedRequestError(409);
      if (item === 4) throw new Error('Source changed');
    });
    await done;
    expect(failed).toEqual([2, 4]);
    expect(sleep).not.toHaveBeenCalled();
  });

  it('stops when the account is refused, or after three lost files in a row', async () => {
    const refused = run(async () => { throw new SeedRequestError(403); });
    await expect(refused.done).rejects.toMatchObject({ status: 403 });
    expect(refused.failed).toEqual([1]);

    const down = run(async () => { throw new SeedRequestError(503); });
    await expect(down.done).rejects.toMatchObject({ status: 503 });
    expect(down.failed).toEqual([1, 2, 3]);

    const flaky = run(async (item) => { if (item !== 3) throw offline(); });
    await flaky.done;
    expect(flaky.failed).toEqual([1, 2, 4, 5]);
  });

  it('cancels without marking the current file as failed', async () => {
    const controller = new AbortController();
    const { done, failed } = run(async (item) => {
      if (item === 2) { controller.abort(); throw new DOMException('', 'AbortError'); }
    }, controller);
    await expect(done).rejects.toThrow();
    expect(failed).toEqual([]);
  });
});
