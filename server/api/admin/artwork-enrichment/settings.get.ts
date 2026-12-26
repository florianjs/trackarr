import { requireAdminSession } from '../../../utils/adminAuth';
import { getArtworkEnrichmentSettings } from '../../../utils/settings';
import { tmdbEnabled } from '../../../utils/tmdb';
import { tmdbCredential } from '../../../utils/artworkProviderKey';

export default defineEventHandler(async event => {
  await requireAdminSession(event);
  const credential = await tmdbCredential();
  return {
    ...(await getArtworkEnrichmentSettings()),
    tmdbConfigured: await tmdbEnabled(),
    tmdbSource: credential.source,
  };
});
