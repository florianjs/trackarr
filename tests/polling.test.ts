import { afterEach, describe, expect, it, vi } from 'vitest';
import { createPollSchedule, noticeFingerprint } from '../app/utils/polling';

describe('visible tab polling', () => {
  afterEach(() => vi.useRealTimers());

  it('accepts a 16-second conversation load across a 15-second timer tick', () => {
    vi.useFakeTimers();
    const poll = createPollSchedule();
    const request = poll.start();
    vi.advanceTimersByTime(15_000);
    expect(poll.due()).toBe(false);
    vi.advanceTimersByTime(1000);
    expect(poll.finish(request)).toBe(true);
    vi.advanceTimersByTime(14_000);
    expect(poll.due()).toBe(true);
  });

  it('switches conversations immediately and ignores results after leaving', () => {
    const poll = createPollSchedule();
    const first = poll.start();
    const second = poll.start();
    expect(poll.finish(first)).toBe(false);
    expect(poll.due()).toBe(false);
    expect(poll.finish(second)).toBe(true);
    const last = poll.start();
    poll.reset();
    expect(poll.finish(last)).toBe(false);
  });

  it('backs off quiet channels and restores the base interval on activity', () => {
    vi.useFakeTimers();
    const poll = createPollSchedule(4000);
    for (let i = 1; i <= 10; i++) {
      expect(poll.finish(poll.start(), true)).toBe(true);
      const delay = i < 5 ? 4000 : i < 10 ? 8000 : 12000;
      vi.advanceTimersByTime(delay - 1000);
      expect(poll.due()).toBe(false);
      vi.advanceTimersByTime(1000);
      expect(poll.due()).toBe(true);
    }
    const slow = poll.start();
    vi.advanceTimersByTime(4000);
    expect(poll.due()).toBe(false);
    const action = poll.start();
    vi.advanceTimersByTime(1000);
    expect(poll.finish(slow, true)).toBe(false);
    vi.advanceTimersByTime(1000);
    expect(poll.finish(action)).toBe(true);
    expect(poll.due()).toBe(false);
    vi.advanceTimersByTime(2000);
    expect(poll.due()).toBe(true);
  });

  it('discards a notice digest if the unread badge changes mid-check', async () => {
    let unread = 2;
    const snapshot = () => unread === 2 ? 'alice:2' : undefined;
    const pending = noticeFingerprint(snapshot);
    unread = 1;
    expect(await pending).toBeUndefined();
    expect(await noticeFingerprint(snapshot)).toBeUndefined();
    unread = 2;
    const version = await noticeFingerprint(snapshot);
    expect(version).toBeTruthy();
    expect(await noticeFingerprint(snapshot)).toBe(version);
  });
});
