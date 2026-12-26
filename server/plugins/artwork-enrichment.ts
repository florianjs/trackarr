import {
  ARTWORK_ENRICHMENT_INTERVAL_MS,
  artworkEnrichmentBusySeconds,
  artworkEnrichmentPanicActive,
  artworkProviderAvailable,
  claimArtworkEnrichmentLease,
  isArtworkEnrichmentPaused,
  releaseArtworkEnrichmentLease,
  runArtworkEnrichment,
} from '../utils/artworkEnrichment';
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
      if (
        await isArtworkEnrichmentPaused()
        || await artworkEnrichmentPanicActive()
        || !await artworkProviderAvailable()
        || (!settings.posters && !settings.banners)
        || await artworkEnrichmentBusySeconds() !== null
      ) return;
      const lease = await claimArtworkEnrichmentLease();
      if (!lease) return;
      const result = await runArtworkEnrichment(
        artworkPassSize(settings.rateLimit),
        settings.rateLimit,
        'automatic',
        lease,
      ).finally(() => releaseArtworkEnrichmentLease(lease));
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
