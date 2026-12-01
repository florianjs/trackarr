import { parseShoutChange, shoutChangedChannel, shoutStreams } from '../utils/shoutStream';

// A message posted through any app process (or node) reaches the streams of
// this one: changes are published on Redis by bumpChannelVersion. A
// connection in subscriber mode cannot run other commands: it gets its own.
export default defineNitroPlugin(async () => {
  if (process.env.NODE_ENV === 'test') return;
  try {
    const { redis } = await import('../redis/client');
    const subscriber = redis.duplicate({
      // Keep trying: until it is back, tabs only notice changes by their slow poll
      retryStrategy: (times: number) => Math.min(times * 200, 3000),
    });
    subscriber.on('error', (err) => {
      console.error('[Shoutbox] Push listener:', err.message);
    });
    subscriber.on('message', (_channel, message) => {
      const change = parseShoutChange(message);
      if (change) shoutStreams.notify(change.channelId, change.version);
    });
    await subscriber.connect();
    // Subscriptions are restored by ioredis after a reconnection
    await subscriber.subscribe(shoutChangedChannel());
  } catch (err) {
    console.error('[Shoutbox] Push listener not started:', (err as Error).message);
  }
});
