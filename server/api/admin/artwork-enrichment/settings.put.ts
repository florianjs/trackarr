import { z } from 'zod';
import { requireAdminSession } from '../../../utils/adminAuth';
import { describeFields, logAdminAction } from '../../../utils/adminLog';
import { validateBody } from '../../../utils/schemas';
import { getArtworkEnrichmentSettings, setSettings, SETTINGS_KEYS } from '../../../utils/settings';
import { encodeAdminTmdbCredential, tmdbCredential } from '../../../utils/artworkProviderKey';

const schema = z.object({
  anilist: z.boolean().optional(),
  tvmaze: z.boolean().optional(),
  posters: z.boolean().optional(),
  banners: z.boolean().optional(),
  rateLimit: z.number().int().positive().max(Number.MAX_SAFE_INTEGER).optional(),
  creditsVisible: z.boolean().optional(),
  tmdbKey: z.string().trim().min(1).max(4096).optional().nullable(),
});

export default defineEventHandler(async event => {
  const session = await requireAdminSession(event);
  const body = await validateBody(event, schema);
  const updates: Record<string, string> = {};
  if (body.anilist !== undefined) updates[SETTINGS_KEYS.ANILIST_POSTERS] = String(body.anilist);
  if (body.tvmaze !== undefined) updates[SETTINGS_KEYS.TVMAZE_POSTERS] = String(body.tvmaze);
  // Local posters and descriptions can outlive the search integration.
  if (body.tvmaze) updates[SETTINGS_KEYS.TVMAZE_CREDIT] = 'true';
  if (body.posters !== undefined) updates[SETTINGS_KEYS.ARTWORK_ENRICHMENT_POSTERS] = String(body.posters);
  if (body.banners !== undefined) updates[SETTINGS_KEYS.ARTWORK_ENRICHMENT_BANNERS] = String(body.banners);
  if (body.rateLimit !== undefined) updates[SETTINGS_KEYS.ARTWORK_ENRICHMENT_RATE_LIMIT] = String(body.rateLimit);
  if (body.creditsVisible !== undefined) updates[SETTINGS_KEYS.ARTWORK_CREDITS_VISIBLE] = String(body.creditsVisible);
  if (body.tmdbKey !== undefined) updates[SETTINGS_KEYS.TMDB_ADMIN_CREDENTIAL] = encodeAdminTmdbCredential(body.tmdbKey);
  if (Object.keys(updates).length) await setSettings(updates);
  const fields = Object.keys(body).filter(key => key !== 'tmdbKey' && body[key as keyof typeof body] !== undefined).sort();
  if (body.tmdbKey !== undefined) fields.push('tmdbCredential');
  await logAdminAction(event, session.user, {
    action: 'settings.artwork_enrichment.update',
    targetType: 'settings',
    summary: describeFields('Updated artwork enrichment', fields),
    // Credential material must never enter the audit table, even encrypted.
    metadata: Object.fromEntries(fields.map(field => [field, field === 'tmdbCredential' ? 'updated' : body[field as keyof typeof body]])),
  });
  const credential = await tmdbCredential();
  return {
    ...(await getArtworkEnrichmentSettings()),
    tmdbConfigured: Boolean(credential.value),
    tmdbSource: credential.source,
    tmdbAdminOverride: credential.adminOverride,
  };
});
