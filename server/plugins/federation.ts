import { eq, sql } from 'drizzle-orm';
import { db, schema } from '../db';
import { invalidateTrackerTorrents } from '../tracker/client';
import { partners, INTERVAL, federationDisabled } from '../federation/protocol';
import { loadPeers } from '../federation/pairing';
import { federationScheduler, synchronize } from '../federation/scheduler';
import { exchange } from '../federation/transport';

export default defineNitroPlugin(async app => {
  if (federationDisabled()) return;
  // A restored installation stays independent even if the old environment
  // is loaded accidentally. Removing the database hold requires a restart.
  const [hold] = await db.select({ key: schema.settings.key }).from(schema.settings)
    .where(eq(schema.settings.key, 'federation_restore_hold')).limit(1)
    .catch(() => [{ key: 'unavailable' }]);
  if (hold) {
    process.env.FEDERATION_DISABLED = 'true';
    console.warn('[Federation] Recovery clearance missing. No exchanges until review and restart.');
    return;
  }
  const secret = useRuntimeConfig().appSecret;
  let timer: ReturnType<typeof setInterval> | undefined;
  let revision = 0;
  const links = schema.federationLinks;
  const runningLinks = new Set<string>();
  let running = false;
  let stopped = false;
  const tick = async () => {
    if (running || stopped) return;
    running = true;
    try {
      const version = revision;
      const active = await db.select().from(links).where(eq(links.state, 'active'));
      if (!active.length) {
        if (version === revision) {
          clearInterval(timer);
          timer = undefined;
        }
        return;
      }
      // Bound housekeeping per tick. Eligibility always checks expiry itself.
      await db.execute(sql`delete from federation_peer_choices where id in (
        select id from federation_peer_choices where expires_at <= timezone('UTC',now())
        order by expires_at limit 250
      )`).catch(()=>console.warn('[Federation] Peer choice cleanup deferred'));
      const { peers } = await loadPeers(db, secret, partners());
      // A slow peer cannot delay the next canary check of another link.
      for (const link of active) {
        if (stopped || runningLinks.has(link.id)) continue;
        const peer = peers.find(p => p.id === link.id);
        if (!peer) continue;
        runningLinks.add(link.id);
        void synchronize(db,peer,link,exchange,invalidateTrackerTorrents,() => stopped)
          .catch(() => console.warn('[Federation] Synchronization temporarily unavailable'))
          .finally(() => runningLinks.delete(link.id));
      }
    } catch {
      console.warn('[Federation] Synchronization temporarily unavailable');
    } finally { running = false; }
  };
  federationScheduler.wake = () => {
    revision++;
    timer ??= setInterval(tick, INTERVAL);
  };
  federationScheduler.wake();
  void tick();
  app.hooks.hook('close', () => {
    stopped = true;
    delete federationScheduler.wake;
    clearInterval(timer);
  });
});
