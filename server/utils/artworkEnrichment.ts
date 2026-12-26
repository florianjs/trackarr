import { randomBytes } from 'node:crypto';
import { and, asc, eq, gt, isNotNull, isNull, or, sql } from 'drizzle-orm';
import { db, schema } from '../db';
import { redis } from '../redis/client';
import { getArtworkEnrichmentSettings, getSetting, getSettingFresh, setSetting, SETTINGS_KEYS } from './settings';
import { PANIC_LOCK_ID } from './panic';
import { artworkHoldAbsent } from './artworkHold';
import { optimizePoster } from './poster';
import { downloadTmdbBackdrop, downloadTmdbPoster, findTmdbTitle, tmdbEnabled, type TmdbKind } from './tmdb';
import { clampArtworkBatchLimit, mayAutofillArtwork, nativeTmdbKind, selectedArtworkKinds, type ArtworkKind } from '../../shared/utils/artworkEnrichment';

/** The scheduler spreads the administrator's hourly release budget across nodes and artwork kinds. */
export const ARTWORK_ENRICHMENT_INTERVAL_MS = 60_000;
export const ARTWORK_ENRICHMENT_JOB_KEY = 'job:artwork-enrichment:running';
export const ARTWORK_ENRICHMENT_LEASE_MS = 55_000;
const ARTWORK_ENRICHMENT_SCAN_KEY = 'artwork:enrichment:scan';
const PREVIOUS_ARTWORK_LEASE_KEY = 'job:artwork-enrichment';
const METADATA_TTL_SECONDS = 24 * 60 * 60;
const IMAGE_TTL_SECONDS = 24 * 60 * 60;
const NEGATIVE_CACHE_SECONDS = 24 * 60 * 60;
const TRANSIENT_CACHE_SECONDS = 10 * 60;
const MAX_REDIS_IMAGE_BYTES = 256 * 1024;
const PASS_WINDOW_MS = 25_000;
const REQUEST_SPACING_MS = 500;
const DEFAULT_RETRY_AFTER_SECONDS = 60;

export interface ArtworkCursor { id: string }
interface Candidate {
  id: string;
  tmdbId: number | null;
  imdbId: string | null;
  tvdbId: number | null;
  categoryId: string;
  kind: TmdbKind;
  poster: string | null;
  banner: string | null;
}
export type ArtworkResult = 'added' | 'skipped' | 'retry' | 'rate_limited';
export interface ArtworkPass {
  processed: number;
  added: number;
  rateLimited: boolean;
  quotaReached: boolean;
  metadataCacheHits: number;
  imageCacheHits: number;
  paused: boolean;
}

export type ArtworkScanMode = 'manual' | 'automatic';
export type ArtworkScanState = 'running' | 'completed' | 'paused' | 'rate_limited' | 'failed';
export interface ArtworkScan {
  mode: ArtworkScanMode;
  state: ArtworkScanState;
  processed: number;
  total: number;
  added: number;
  startedAt: string;
  finishedAt?: string;
}

export interface ArtworkScanStatus {
  paused: boolean;
  scan: ArtworkScan | null;
}

const hourBucket = () => Math.floor(Date.now() / 3_600_000);
const budgetKey = () => `artwork:enrichment:hour:${hourBucket()}`;
const budgetExpiryMs = () => 3_600_000 - (Date.now() % 3_600_000) + 60_000;

function parseScan(raw: string | null): ArtworkScan | null {
  try {
    const value = JSON.parse(raw ?? 'null') as Partial<ArtworkScan> | null;
    if (!value || (value.mode !== 'manual' && value.mode !== 'automatic')
      || !['running', 'completed', 'paused', 'rate_limited', 'failed'].includes(value.state ?? '')
      || !Number.isSafeInteger(value.processed) || !Number.isSafeInteger(value.total)
      || !Number.isSafeInteger(value.added) || typeof value.startedAt !== 'string') return null;
    return value as ArtworkScan;
  } catch { return null; }
}

async function readScan(): Promise<ArtworkScan | null> {
  return parseScan(await redis.get(ARTWORK_ENRICHMENT_SCAN_KEY).catch(() => null));
}

async function writeScan(scan: ArtworkScan): Promise<void> {
  // No expiry: administrators should retain the last completed or failed pass
  // through restarts. Redis remains the right place for operational state.
  await redis.set(ARTWORK_ENRICHMENT_SCAN_KEY, JSON.stringify(scan)).catch(() => {});
}

export async function isArtworkEnrichmentPaused(): Promise<boolean> {
  return (await getSettingFresh(SETTINGS_KEYS.ARTWORK_ENRICHMENT_PAUSED)) === 'true';
}

export async function getArtworkScanStatus(): Promise<ArtworkScanStatus> {
  const [paused, scan, lease] = await Promise.all([
    isArtworkEnrichmentPaused(), readScan(), redis.pttl(ARTWORK_ENRICHMENT_JOB_KEY),
  ]);
  return { paused, scan: scan?.state === 'running' && lease === -2 ? { ...scan, state: 'failed' } : scan };
}

export async function setArtworkEnrichmentPaused(paused: boolean): Promise<ArtworkScanStatus> {
  await setSetting(SETTINGS_KEYS.ARTWORK_ENRICHMENT_PAUSED, String(paused));
  return getArtworkScanStatus();
}

/** Honor an hourly batch already started by the previous scheduler during an upgrade. */
export async function previousArtworkLeaseSeconds(): Promise<number> {
  const remaining = await redis.pttl(PREVIOUS_ARTWORK_LEASE_KEY);
  return Math.max(0, Math.ceil(remaining / 1000));
}

/**
 * Atomically consume one release only once we have selected it. Redis trouble
 * fails closed, avoiding a surprise bulk run while coordination is down.
 */
export async function consumeArtworkBudget(hourlyLimit: number): Promise<boolean> {
  const script = `local current=tonumber(redis.call('GET', KEYS[1]) or '0')
if current >= tonumber(ARGV[1]) then return 0 end
current=redis.call('INCR', KEYS[1])
if current == 1 then redis.call('PEXPIRE', KEYS[1], ARGV[2]) end
return 1`;
  try {
    return await redis.eval(script, 1, budgetKey(), String(clampArtworkBatchLimit(hourlyLimit)), String(budgetExpiryMs())) === 1;
  } catch {
    return false;
  }
}

type ArtworkPaths = { poster?: string; banner?: string };

/**
 * Providers are deliberately ordered: a future provider may be added without
 * changing the worker, and the first enabled provider able to resolve the
 * release's exact external id owns that slot. We never fall back to title
 * matching here, which keeps automatic enrichment non-destructive.
 */
interface ArtworkProvider {
  key: string;
  enabled: () => Promise<boolean>;
  matches: () => ReturnType<typeof isNotNull>;
  exactId: (candidate: Candidate) => string | number | null;
  paths: (candidate: Candidate, id: string | number) => Promise<ArtworkPaths | null>;
  download: Record<ArtworkKind, (path: string) => Promise<Uint8Array>>;
}

const artworkProviders: readonly ArtworkProvider[] = [{
  key: 'tmdb',
  enabled: tmdbEnabled,
  matches: () => gt(schema.torrents.tmdbId, 0),
  exactId: candidate => candidate.tmdbId,
  async paths(candidate, id) {
    const title = await findTmdbTitle({ tmdbId: Number(id), kind: candidate.kind });
    return title ? { poster: title.posterPath ?? undefined, banner: title.backdropPath } : null;
  },
  download: { poster: downloadTmdbPoster, banner: downloadTmdbBackdrop },
}];

async function activeArtworkProviders() {
  const enabled = await Promise.all(artworkProviders.map(provider => provider.enabled()));
  return artworkProviders.filter((_, index) => enabled[index]);
}

export async function artworkProviderAvailable(): Promise<boolean> {
  return (await activeArtworkProviders()).length > 0;
}

function parseCursor(raw: string | null): ArtworkCursor | undefined {
  try {
    const id = (JSON.parse(raw ?? '{}') as { id?: unknown }).id;
    return typeof id === 'string' ? { id } : undefined;
  } catch { return undefined; }
}

async function readCursor(): Promise<ArtworkCursor | undefined> {
  return parseCursor(await getSetting(SETTINGS_KEYS.ARTWORK_ENRICHMENT_CURSOR));
}

async function writeCursor(cursor: ArtworkCursor | undefined): Promise<void> {
  await setSetting(SETTINGS_KEYS.ARTWORK_ENRICHMENT_CURSOR, JSON.stringify(cursor ?? {}));
}

function categoryIsFilmOrTv() {
  return or(
    and(sql`${schema.categories.newznabId} >= 2000`, sql`${schema.categories.newznabId} < 3000`),
    and(sql`${schema.categories.newznabId} >= 5000`, sql`${schema.categories.newznabId} < 6000`),
  );
}

function eligibleArtwork(kinds: ArtworkKind[], providers: ArtworkProvider[]) {
  const missing = or(...kinds.map(kind => and(
    isNull(schema.torrents[kind]),
    artworkHoldAbsent(schema.torrents.id, kind),
  )));
  return and(
    eq(schema.torrents.isActive, true),
    eq(schema.torrents.isApproved, true),
    or(...providers.map(provider => provider.matches())),
    categoryIsFilmOrTv(),
    missing,
  );
}

async function findCandidate(kinds: ArtworkKind[], providers: ArtworkProvider[], cursor?: ArtworkCursor): Promise<Candidate | null> {
  const row = (await db.select({
    id: schema.torrents.id,
    tmdbId: schema.torrents.tmdbId,
    imdbId: schema.torrents.imdbId,
    tvdbId: schema.torrents.tvdbId,
    categoryId: schema.categories.id,
    newznabId: schema.categories.newznabId,
    poster: schema.torrents.poster,
    banner: schema.torrents.banner,
  }).from(schema.torrents)
    .innerJoin(schema.categories, eq(schema.categories.id, schema.torrents.categoryId))
    .where(and(
      eligibleArtwork(kinds, providers),
      ...(cursor ? [gt(schema.torrents.id, cursor.id)] : []),
    )).orderBy(asc(schema.torrents.id)).limit(1))[0];
  if (!row) return null;
  const kind = nativeTmdbKind(row.newznabId);
  return kind && mayAutofillArtwork({ active: true, approved: true, current: null, newznabId: row.newznabId })
    ? { ...row, kind } : null;
}

async function waitForProviderSlot(providerKey = 'tmdb'): Promise<void> {
  const key = `artwork:provider:${providerKey}:next`;
  // One shared slot per half-second keeps every app node below 2 calls/s.
  // A short wait is kinder than a burst followed by an upstream 429.
  for (let attempts = 0; attempts < 120; attempts++) {
    if (await redis.set(key, '1', 'PX', REQUEST_SPACING_MS, 'NX').catch(() => null)) return;
    await new Promise(resolve => setTimeout(resolve, 50));
  }
  throw createError({ statusCode: 429, message: 'Artwork provider is busy' });
}

async function nextCandidate(kinds: ArtworkKind[], providers: ArtworkProvider[], cursor?: ArtworkCursor): Promise<Candidate | null> {
  let candidate = await findCandidate(kinds, providers, cursor);
  if (!candidate && cursor) {
    await writeCursor(undefined);
    candidate = await findCandidate(kinds, providers);
  }
  return candidate;
}

type ProviderMatch = { provider: ArtworkProvider; id: string | number };
const metadataKey = ({ provider, id }: ProviderMatch, candidate: Candidate) => `artwork:${provider.key}:metadata:${candidate.kind}:${id}`;
const imageKey = ({ provider, id }: ProviderMatch, kind: ArtworkKind, candidate: Candidate) => `artwork:${provider.key}:image:${kind}:${candidate.kind}:${id}`;
const negativeKey = ({ provider, id }: ProviderMatch, kind: ArtworkKind, candidate: Candidate) => `artwork:${provider.key}:negative:${kind}:${candidate.kind}:${id}`;
const providerBackoffKey = (providerKey = 'tmdb') => `artwork:provider:${providerKey}:retry-after`;

async function providerBackoffActive(providerKey = 'tmdb'): Promise<boolean> {
  const seconds = await redis.ttl(providerBackoffKey(providerKey)).catch(() => -1);
  return seconds > 0;
}

/** Share pacing and the provider's cooldown between scheduled and manual requests. */
export async function requestArtworkFromProvider<T>(request: () => Promise<T>, providerKey = 'tmdb'): Promise<T> {
  if (await providerBackoffActive(providerKey)) {
    throw createError({ statusCode: 429, message: 'Artwork provider is temporarily rate-limited' });
  }
  await waitForProviderSlot(providerKey);
  try {
    return await request();
  } catch (error) {
    const response = error as { statusCode?: number; data?: { retryAfterSeconds?: number } };
    if (response.statusCode === 429) {
      const retry = response.data?.retryAfterSeconds ?? DEFAULT_RETRY_AFTER_SECONDS;
      await redis.set(providerBackoffKey(providerKey), '1', 'EX', retry).catch(() => {});
    }
    throw error;
  }
}

async function metadata(match: ProviderMatch, candidate: Candidate, stats: ArtworkPass): Promise<ArtworkPaths | null> {
  const key = metadataKey(match, candidate);
  const cached = await redis.get(key).catch(() => null);
  if (cached) {
    try {
      const paths = JSON.parse(cached) as ArtworkPaths | null;
      stats.metadataCacheHits++;
      return paths;
    } catch { /* refetch malformed cache */ }
  }
  const found = await requestArtworkFromProvider(() => match.provider.paths(candidate, match.id), match.provider.key);
  await redis.set(key, JSON.stringify(found), 'EX', METADATA_TTL_SECONDS).catch(() => {});
  return found;
}

async function optimizedImage(match: ProviderMatch, kind: ArtworkKind, candidate: Candidate, paths: ArtworkPaths, stats: ArtworkPass): Promise<Buffer | null> {
  const key = imageKey(match, kind, candidate);
  const cached = await redis.getBuffer(key).catch(() => null);
  if (cached) {
    stats.imageCacheHits++;
    return cached;
  }
  const path = paths[kind];
  if (!path) return null;
  const input = await requestArtworkFromProvider(() => match.provider.download[kind](path), match.provider.key);
  const data = await optimizePoster(input, kind);
  if (data.length <= MAX_REDIS_IMAGE_BYTES) await redis.set(key, data, 'EX', IMAGE_TTL_SECONDS).catch(() => {});
  return data;
}

async function storeIfStillEmpty(candidate: Candidate, kind: ArtworkKind, data: Buffer): Promise<boolean> {
  const name = `${kind}-${randomBytes(8).toString('hex')}.webp`;
  return db.transaction(async tx => {
    await tx.execute(sql`select pg_advisory_xact_lock_shared(${PANIC_LOCK_ID})`);
    const [panic] = await tx.select().from(schema.panicState).limit(1);
    if (panic?.isEncrypted) return false;
    // Take the same row lock as manual deletion. The following update then
    // sees any hold inserted by the editor that previously owned the lock.
    const [torrent] = await tx.select({ id: schema.torrents.id }).from(schema.torrents)
      .where(eq(schema.torrents.id, candidate.id)).for('update');
    if (!torrent) return false;
    const empty = kind === 'poster' ? isNull(schema.torrents.poster) : isNull(schema.torrents.banner);
    const update = kind === 'poster' ? { poster: name } : { banner: name };
    const updated = await tx.update(schema.torrents).set(update).where(and(
      eq(schema.torrents.id, candidate.id), eq(schema.torrents.tmdbId, candidate.tmdbId),
      eq(schema.torrents.categoryId, candidate.categoryId), eq(schema.torrents.isActive, true),
      eq(schema.torrents.isApproved, true), empty, artworkHoldAbsent(candidate.id, kind),
    )).returning({ id: schema.torrents.id });
    if (updated.length === 0) return false;
    await tx.insert(schema.uploads).values({ name, contentType: 'image/webp', data });
    return true;
  });
}

async function enrichFromProvider(match: ProviderMatch, kind: ArtworkKind, candidate: Candidate, stats: ArtworkPass): Promise<ArtworkResult> {
  const key = negativeKey(match, kind, candidate);
  if (await redis.get(key).catch(() => null)) return 'skipped';
  try {
    if (await providerBackoffActive(match.provider.key)) return 'rate_limited';
    const paths = await metadata(match, candidate, stats);
    const data = paths ? await optimizedImage(match, kind, candidate, paths, stats) : null;
    if (!data) {
      await redis.set(key, '1', 'EX', NEGATIVE_CACHE_SECONDS).catch(() => {});
      return 'skipped';
    }
    return await storeIfStillEmpty(candidate, kind, data) ? 'added' : 'skipped';
  } catch (error) {
    const status = (error as { statusCode?: number }).statusCode;
    if (status === 429) return 'rate_limited';
    await redis.set(key, '1', 'EX', TRANSIENT_CACHE_SECONDS).catch(() => {});
    return 'retry';
  }
}

async function enrichKind(providers: ArtworkProvider[], kind: ArtworkKind, candidate: Candidate, stats: ArtworkPass): Promise<ArtworkResult> {
  if (candidate[kind]) return 'skipped';
  let rateLimited = false;
  for (const provider of providers) {
    const id = provider.exactId(candidate);
    if (!id) continue;
    const result = await enrichFromProvider({ provider, id }, kind, candidate, stats);
    if (result === 'added') return result;
    rateLimited ||= result === 'rate_limited';
  }
  return rateLimited ? 'rate_limited' : 'skipped';
}

async function panicActive(): Promise<boolean> {
  return (await db.select({ encrypted: schema.panicState.isEncrypted }).from(schema.panicState).limit(1))[0]?.encrypted === true;
}

/** Bounded queue pass. A release counts once even when both portrait and cover are filled. */
export async function runArtworkEnrichment(limit: number, hourlyLimit?: number, mode: ArtworkScanMode = 'automatic'): Promise<ArtworkPass> {
  let target = 0;
  const stats: ArtworkPass = { processed: 0, added: 0, rateLimited: false, quotaReached: false, metadataCacheHits: 0, imageCacheHits: 0, paused: false };
  const startedAt = new Date().toISOString();
  const updateScan = async (state: ArtworkScanState, finished = false) => {
    await writeScan({ mode, state, processed: stats.processed, total: target, added: stats.added, startedAt, ...(finished ? { finishedAt: new Date().toISOString() } : {}) });
  };
  try {
    if (await isArtworkEnrichmentPaused()) {
      stats.paused = true;
      return stats;
    }
    if (await panicActive()) return stats;
    const settings = await getArtworkEnrichmentSettings();
    const providers = await activeArtworkProviders();
    const kinds = selectedArtworkKinds(settings);
    const budget = hourlyLimit ?? settings.rateLimit;
    if (kinds.length === 0 || providers.length === 0) return stats;
    const exhausted = Number(await redis.get(budgetKey())) >= budget;
    if (exhausted) {
      stats.quotaReached = true;
      return stats;
    }
    if ((await Promise.all(providers.map(provider => providerBackoffActive(provider.key)))).every(Boolean)) {
      stats.rateLimited = true;
      if (mode === 'manual') await updateScan('rate_limited', true);
      return stats;
    }
    const window = await db.select({ id: schema.torrents.id }).from(schema.torrents)
      .innerJoin(schema.categories, eq(schema.categories.id, schema.torrents.categoryId))
      .where(eligibleArtwork(kinds, providers)).limit(clampArtworkBatchLimit(limit));
    target = window.length;
    if (!target && mode === 'automatic') return stats;
    await updateScan('running');
    let cursor = await readCursor();
    const seen = new Set<string>();
    const deadline = Date.now() + PASS_WINDOW_MS;
    while (stats.processed < target && Date.now() < deadline) {
      // Check the persisted flag before moving to the next release.
      if (await isArtworkEnrichmentPaused()) {
        stats.paused = true;
        await updateScan('paused', true);
        return stats;
      }
      const candidate = await nextCandidate(kinds, providers, cursor);
      if (!candidate || seen.has(candidate.id)) break;
      if (!(await consumeArtworkBudget(budget))) {
        stats.quotaReached = true;
        await updateScan('completed', true);
        return stats;
      }
      seen.add(candidate.id);
      for (const kind of kinds) {
        const result = await enrichKind(providers, kind, candidate, stats);
        if (result === 'added') stats.added++;
        if (result === 'rate_limited') {
          stats.rateLimited = true;
          await updateScan('rate_limited', true);
          return stats;
        }
      }
      cursor = { id: candidate.id };
      stats.processed++;
      await writeCursor(cursor);
      await updateScan('running');
    }
    stats.paused = await isArtworkEnrichmentPaused();
    await updateScan(stats.paused && stats.processed < target ? 'paused' : 'completed', true);
    return stats;
  } catch (error) {
    await updateScan('failed', true);
    throw error;
  }
}
