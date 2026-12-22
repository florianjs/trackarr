import { db } from '../db';
import { sourcePulse, sourceReadings } from '../redis/cache';
import { redis } from '../redis/client';
import { claim } from '../redis/claim';
import { getTrackerStatus } from '../tracker/client';
import { isDemoMode } from '../utils/demo';
import { collectSources } from '../utils/sourceWatch';

export default defineNitroPlugin(app => {
  if (isDemoMode()) return;
  let running = false;
  const tick = async () => {
    if (running) return;
    running = true;
    try {
      await collectSources(db, {
        async status() {
          if (!(await claim(redis, 'job:source-watch', 50_000))) return undefined;
          const [tracker, updatedAt] = await Promise.all([getTrackerStatus(), sourcePulse()]);
          return tracker && updatedAt ? {published:tracker.published,uptimeSeconds:tracker.uptimeSeconds,updatedAt} : null;
        },
        counts: sourceReadings,
      });
    } catch { console.warn('[Source watch] Measurement unavailable'); }
    finally { running = false; }
  };
  const timer = setInterval(tick, 60_000);
  app.hooks.hook('close', () => { clearInterval(timer); });
});
