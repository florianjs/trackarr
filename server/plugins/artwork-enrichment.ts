import { redis } from '../redis/client';
import { claim } from '../redis/claim';
import { ARTWORK_ENRICHMENT_INTERVAL_MS, ARTWORK_ENRICHMENT_JOB_KEY, ARTWORK_ENRICHMENT_LEASE_MS, artworkProviderAvailable, isArtworkEnrichmentPaused, previousArtworkLeaseSeconds, runArtworkEnrichment } from '../utils/artworkEnrichment';
import { getArtworkEnrichmentSettings } from '../utils/settings';
import { artworkPassSize } from '../../shared/utils/artworkEnrichment';

/**
 * An opt-in, cross-node-safe maintenance pass. It never runs concurrently,
 * and does no work while both administration switches remain off.
 */
export default defineNitroPlugin(app => {
  if (process.env.NODE_ENV === 'test') return;
  let running = false;
  const tick = async () => {
    if (running) return;
    running = true;
    try {
      const settings = await getArtworkEnrichmentSettings();
      if (await isArtworkEnrichmentPaused() || !await artworkProviderAvailable() || (!settings.posters && !settings.banners)) return;
      if (await previousArtworkLeaseSeconds()) return;
      if (!(await claim(redis, ARTWORK_ENRICHMENT_JOB_KEY, ARTWORK_ENRICHMENT_LEASE_MS))) return;
      const result = await runArtworkEnrichment(artworkPassSize(settings.rateLimit), settings.rateLimit, 'automatic');
      if (result.processed) console.info('[Artwork] Enrichment pass', JSON.stringify(result));
    } catch (error) {
      console.warn('[Artwork] Enrichment deferred:', (error as Error).message);
    } finally {
      running = false;
    }
  };
  const initial = setTimeout(() => { void tick(); }, 20_000);
  const timer = setInterval(() => { void tick(); }, 60_000);
  app.hooks.hook('close', () => { clearTimeout(initial); clearInterval(timer); });
});
