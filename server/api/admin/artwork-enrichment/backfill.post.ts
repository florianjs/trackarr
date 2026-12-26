import { z } from 'zod';
import { requireAdminSession } from '../../../utils/adminAuth';
import { logAdminAction } from '../../../utils/adminLog';
import { claim } from '../../../redis/claim';
import { redis } from '../../../redis/client';
import { ARTWORK_ENRICHMENT_JOB_KEY, ARTWORK_ENRICHMENT_LEASE_MS, artworkProviderAvailable, getArtworkScanStatus, isArtworkEnrichmentPaused, previousArtworkLeaseSeconds, runArtworkEnrichment } from '../../../utils/artworkEnrichment';
import { getArtworkEnrichmentSettings } from '../../../utils/settings';
import { validateBody } from '../../../utils/schemas';

const bodySchema = z.object({ limit: z.number().int().positive().max(Number.MAX_SAFE_INTEGER).optional() });

/**
 * Request the same hourly budget as the scheduler. The Redis lease makes this
 * safe beside another app node and returns a clear busy state instead of
 * silently running a second batch.
 */
export default defineEventHandler(async event => {
  const session = await requireAdminSession(event);
  const body = await validateBody(event, bodySchema);
  const settings = await getArtworkEnrichmentSettings();
  if (await isArtworkEnrichmentPaused()) return { status: 'paused', ...(await getArtworkScanStatus()) };
  if (!await artworkProviderAvailable()) throw createError({ statusCode: 409, message: 'No artwork provider is configured' });
  if (!settings.posters && !settings.banners) throw createError({ statusCode: 409, message: 'Artwork enrichment is disabled' });
  const previous = await previousArtworkLeaseSeconds();
  if (previous) return { status: 'quota_reached', nextRunAfterSeconds: previous };
  if (!(await claim(redis, ARTWORK_ENRICHMENT_JOB_KEY, ARTWORK_ENRICHMENT_LEASE_MS))) {
    const remaining = await redis.pttl(ARTWORK_ENRICHMENT_JOB_KEY);
    return { status: 'quota_reached', nextRunAfterSeconds: Math.max(0, Math.ceil(remaining / 1000)) };
  }
  const result = await runArtworkEnrichment(Math.min(body.limit ?? settings.rateLimit, settings.rateLimit), settings.rateLimit, 'manual');
  if (result.paused) return { status: 'paused', ...result, ...(await getArtworkScanStatus()) };
  if (result.quotaReached && !result.processed) {
    return { status: 'quota_reached', nextRunAfterSeconds: Math.max(0, Math.ceil((3_600_000 - (Date.now() % 3_600_000)) / 1000)) };
  }
  await logAdminAction(event, session.user, {
    action: 'settings.artwork_enrichment.backfill', targetType: 'settings',
    summary: `Ran artwork enrichment for ${result.processed} releases`, metadata: result,
  });
  return { status: result.rateLimited ? 'provider_rate_limited' : 'completed', ...result };
});
