import { requireAdminSession } from '../../../utils/adminAuth';
import { getArtworkEnrichmentSettings } from '../../../utils/settings';
import { tmdbCredential } from '../../../utils/artworkProviderKey';

export default defineEventHandler(async event => {
  await requireAdminSession(event);
  const credential = await tmdbCredential();
  return {
    ...(await getArtworkEnrichmentSettings()),
    tmdbConfigured: Boolean(credential.value),
    tmdbSource: credential.source,
    tmdbAdminOverride: credential.adminOverride,
  };
});
