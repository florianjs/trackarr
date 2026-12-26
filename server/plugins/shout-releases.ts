import { claim } from '../redis/claim';
import { redis } from '../redis/client';
import { isDemoMode } from '../utils/demo';
import { announceReleases } from '../utils/shoutReleases';

/** Announces new torrents in the shoutbox channel chosen by an admin, once a minute. */
export default defineNitroPlugin((app) => {
  if (isDemoMode()) return;
  let running = false;
  const tick = async () => {
    if (running) return;
    running = true;
    try {
      // One node a minute is enough. Two at once would still announce only once.
      if (await claim(redis, 'job:shout-releases', 55_000)) await announceReleases();
    } catch (error) {
      if ((error as { statusCode?: number }).statusCode !== 503) console.warn('[Shoutbox] Announcing new torrents failed');
    } finally {
      running = false;
    }
  };
  const timer = setInterval(tick, 60_000);
  app.hooks.hook('close', () => { clearInterval(timer); });
});
