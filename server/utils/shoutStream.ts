/**
 * Shoutbox push: open tabs keep one event stream and are told when a channel
 * they can read has changed, instead of asking every 4 seconds whether it did
 * (the polling was 45 % of the requests of the site in the December 2026 load
 * audit).
 *
 * The stream only carries "channel X is now at version V": the messages are
 * still fetched through the usual endpoint, with its access checks. A stream
 * is closed after a few minutes so that the browser reconnects and the
 * account is checked again.
 */

export type ShoutListener = (channelId: string, version: string) => void;

/** Streams one member may keep open (tabs); the next one falls back to polling */
export const MAX_STREAMS_PER_USER = 4;

// ioredis prefixes keys, not pub/sub channels: add the prefix ourselves
export function shoutChangedChannel(): string {
  return `${process.env.REDIS_KEY_PREFIX || 'ot:'}shout:changed`;
}

export function formatShoutChange(channelId: string, version: string): string {
  return `${channelId}:${version}`;
}

/** `<channel id>:<version>`, as published by bumpChannelVersion */
export function parseShoutChange(message: string): { channelId: string; version: string } | null {
  const at = message.lastIndexOf(':');
  if (at <= 0 || at === message.length - 1) return null;
  return { channelId: message.slice(0, at), version: message.slice(at + 1) };
}

export class ShoutStreams {
  private byChannel = new Map<string, Set<ShoutListener>>();
  private perUser = new Map<string, number>();

  constructor(private readonly maxPerUser = MAX_STREAMS_PER_USER) {}

  /**
   * Register a stream of `userId` on the channels it may read. Returns how to
   * remove it, or null when the member already has too many streams open.
   */
  open(userId: string, channelIds: string[], listener: ShoutListener): (() => void) | null {
    const count = this.perUser.get(userId) ?? 0;
    if (count >= this.maxPerUser) return null;
    this.perUser.set(userId, count + 1);
    for (const id of channelIds) {
      let listeners = this.byChannel.get(id);
      if (!listeners) this.byChannel.set(id, (listeners = new Set()));
      listeners.add(listener);
    }
    let closed = false;
    return () => {
      if (closed) return;
      closed = true;
      const left = (this.perUser.get(userId) ?? 1) - 1;
      if (left > 0) this.perUser.set(userId, left);
      else this.perUser.delete(userId);
      for (const id of channelIds) {
        const listeners = this.byChannel.get(id);
        listeners?.delete(listener);
        if (listeners?.size === 0) this.byChannel.delete(id);
      }
    };
  }

  /** Tell every stream registered on the channel. One failing never stops the others */
  notify(channelId: string, version: string): number {
    const listeners = this.byChannel.get(channelId);
    if (!listeners) return 0;
    for (const listener of [...listeners]) {
      try {
        listener(channelId, version);
      } catch {
        // A stream that cannot be written to is removed by its own close handler
      }
    }
    return listeners.size;
  }

  get size(): number {
    let total = 0;
    for (const count of this.perUser.values()) total += count;
    return total;
  }
}

/** Streams of this app process */
export const shoutStreams = new ShoutStreams();
