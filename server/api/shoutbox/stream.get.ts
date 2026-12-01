import { db } from '../../db';
import { requireShoutViewer } from '../../utils/shoutbox';
import { canReadChannel } from '../../utils/shoutboxRules';
import { shoutStreams } from '../../utils/shoutStream';

// Event sent while nothing happens, so that proxies keep the stream open
const HEARTBEAT_MS = 25_000;
// The browser reconnects by itself: the account and its channels are checked again
const LIFETIME_MS = 8 * 60_000;
const LIFETIME_JITTER_MS = 4 * 60_000;

/**
 * GET /api/shoutbox/stream
 * Server-sent events: `changed` with `{ channel, version }` each time a
 * channel the member can read changes. See server/utils/shoutStream.ts.
 */
export default defineEventHandler(async (event) => {
  const viewer = await requireShoutViewer(event);
  const channels = await db.query.shoutChannels.findMany();
  const readable = channels.filter((channel) => canReadChannel(channel, viewer)).map((c) => c.id);

  const stream = createEventStream(event);
  const close = shoutStreams.open(viewer.id, readable, (channel, version) => {
    void stream.push({ event: 'changed', data: JSON.stringify({ channel, version }) });
  });
  if (!close) {
    // Too many tabs: this one keeps polling
    throw createError({ statusCode: 429, message: 'Too many shoutbox streams' });
  }

  const heartbeat = setInterval(() => void stream.push({ event: 'ping', data: '' }), HEARTBEAT_MS);
  const lifetime = setTimeout(
    () => void stream.close(),
    LIFETIME_MS + Math.random() * LIFETIME_JITTER_MS
  );
  stream.onClosed(() => {
    clearInterval(heartbeat);
    clearTimeout(lifetime);
    close();
  });

  // Reconnection delay, spread so that tabs do not all come back together
  void stream.push({ retry: 2000 + Math.floor(Math.random() * 4000), event: 'ready', data: '{}' });
  return stream.send();
});
