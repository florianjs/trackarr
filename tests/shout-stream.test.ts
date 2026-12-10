import { describe, expect, it, vi } from 'vitest';
import {
  ShoutStreams,
  formatShoutChange,
  parseShoutChange,
  shoutChangedChannel,
} from '../server/utils/shoutStream';

describe('shoutbox change messages', () => {
  it('round-trip a channel and its version', () => {
    const message = formatShoutChange('45d7cd92-dcc6-486d-b3db-bad9aff058fb', 'a1b2c3d4');
    expect(parseShoutChange(message)).toEqual({
      channelId: '45d7cd92-dcc6-486d-b3db-bad9aff058fb',
      version: 'a1b2c3d4',
    });
  });

  it('ignore anything else', () => {
    expect(parseShoutChange('')).toBeNull();
    expect(parseShoutChange('no-separator')).toBeNull();
    expect(parseShoutChange(':version')).toBeNull();
    expect(parseShoutChange('channel:')).toBeNull();
  });

  it('use the same key prefix as the rest of Redis', () => {
    const before = process.env.REDIS_KEY_PREFIX;
    process.env.REDIS_KEY_PREFIX = 'tr:';
    expect(shoutChangedChannel()).toBe('tr:shout:changed');
    delete process.env.REDIS_KEY_PREFIX;
    expect(shoutChangedChannel()).toBe('ot:shout:changed');
    if (before !== undefined) process.env.REDIS_KEY_PREFIX = before;
  });
});

describe('open shoutbox streams', () => {
  it('tell a stream about the channels it registered for, and only those', () => {
    const streams = new ShoutStreams();
    const alice = vi.fn();
    const bob = vi.fn();
    streams.open('alice', ['general', 'staff'], alice);
    streams.open('bob', ['general'], bob);

    expect(streams.notify('staff', 'v1')).toBe(1);
    expect(alice).toHaveBeenCalledWith('staff', 'v1');
    expect(bob).not.toHaveBeenCalled();

    expect(streams.notify('general', 'v2')).toBe(2);
    expect(bob).toHaveBeenCalledWith('general', 'v2');
    expect(streams.notify('unknown', 'v3')).toBe(0);
  });

  it('forget a closed stream, once', () => {
    const streams = new ShoutStreams();
    const listener = vi.fn();
    const close = streams.open('alice', ['general'], listener)!;
    expect(streams.size).toBe(1);
    close();
    close();
    expect(streams.size).toBe(0);
    expect(streams.notify('general', 'v1')).toBe(0);
    expect(listener).not.toHaveBeenCalled();
  });

  it('refuse more streams than one member may open, and free the place on close', () => {
    const streams = new ShoutStreams(2);
    const first = streams.open('alice', ['general'], vi.fn());
    expect(streams.open('alice', ['general'], vi.fn())).not.toBeNull();
    expect(streams.open('alice', ['general'], vi.fn())).toBeNull();
    // Another member is not affected
    expect(streams.open('bob', ['general'], vi.fn())).not.toBeNull();
    first!();
    expect(streams.open('alice', ['general'], vi.fn())).not.toBeNull();
  });

  it('keep telling the others when one stream fails', () => {
    const streams = new ShoutStreams();
    const healthy = vi.fn();
    streams.open('alice', ['general'], () => {
      throw new Error('socket gone');
    });
    streams.open('bob', ['general'], healthy);
    expect(() => streams.notify('general', 'v1')).not.toThrow();
    expect(healthy).toHaveBeenCalledWith('general', 'v1');
  });
});
