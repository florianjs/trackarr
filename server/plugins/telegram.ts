import { db, schema } from '../db';
import { claim } from '../redis/claim';
import { redis } from '../redis/client';
import { isDemoMode } from '../utils/demo';
import { postNewTorrents } from '../utils/telegram';

/**
 * Posts new torrents in the Telegram channel chosen by an admin, once a minute.
 * With several app nodes, only the first to claim a minute runs it.
 */
export default defineNitroPlugin((app) => {
  if (isDemoMode()) return;
  let running = false;
  const tick = async () => {
    if (running) return;
    running = true;
    try {
      if (!(await claim(redis, 'job:telegram', 55_000))) return;
      // Panic mode: names and descriptions are ciphertext
      const [panic] = await db.select().from(schema.panicState).limit(1);
      if (panic?.isEncrypted) return;
      await postNewTorrents();
    } catch {
      console.warn('[Telegram] Run failed');
    } finally {
      running = false;
    }
  };
  const timer = setInterval(tick, 60_000);
  app.hooks.hook('close', () => { clearInterval(timer); });
});
