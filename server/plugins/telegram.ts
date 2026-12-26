import { randomUUID } from 'node:crypto';
import { claim, claimOwned, releaseClaim, renewClaim } from '../redis/claim';
import { redis } from '../redis/client';
import { isDemoMode } from '../utils/demo';
import { postNewTorrents, telegramBlocked } from '../utils/telegram';

const LOCK = 'lock:telegram';
// Renewed before each message, which takes 8 seconds at most
const LOCK_MS = 30_000;

/**
 * Posts new torrents in the Telegram channel chosen by an admin, once a minute.
 * With several app nodes, only the first to claim a minute runs it, and never
 * while another node is still posting.
 */
export default defineNitroPlugin((app) => {
  if (isDemoMode()) return;
  let running = false;
  const tick = async () => {
    if (running) return;
    running = true;
    let token: string | null = null;
    try {
      if (!(await claim(redis, 'job:telegram', 55_000))) return;
      const owner = await claimOwned(redis, LOCK, LOCK_MS, randomUUID());
      if (!owner) return;
      token = owner;
      if (await telegramBlocked()) return;
      await postNewTorrents(() => renewClaim(redis, LOCK, owner, LOCK_MS));
    } catch {
      console.warn('[Telegram] Run failed');
    } finally {
      if (token) await releaseClaim(redis, LOCK, token).catch(() => {});
      running = false;
    }
  };
  const timer = setInterval(tick, 60_000);
  app.hooks.hook('close', () => { clearInterval(timer); });
});
