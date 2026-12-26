import { randomBytes } from 'node:crypto';
import { and, asc, eq, gt, isNotNull, isNull, or, sql } from 'drizzle-orm';
import { db, schema } from '../db';
import { redis } from '../redis/client';
import { claimOwned, releaseClaim, renewClaim } from '../redis/claim';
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
const ARTWORK_ENRICHMENT_CURSOR_KEY = 'artwork:enrichment:cursor';
const PREVIOUS_ARTWORK_LEASE_KEY = 'job:artwork-enrichment';
const METADATA_TTL_SECONDS = 24 * 60 * 60;
const IMAGE_TTL_SECONDS = 24 * 60 * 60;
const NEGATIVE_CACHE_SECONDS = 24 * 60 * 60;
const TRANSIENT_CACHE_SECONDS = 10 * 60;
const MAX_REDIS_IMAGE_BYTES = 256 * 1024;
const PASS_WINDOW_MS = 25_000;
const REQUEST_SPACING_MS = 500;
const DEFAULT_RETRY_AFTER_SECONDS = 60;
const LEASE_RENEW_INTERVAL_MS = Math.floor(ARTWORK_ENRICHMENT_LEASE_MS / 3);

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
  eligibleSlots: Record<ArtworkKind, boolean>;
}
export type ArtworkResult = 'added' | 'skipped' | 'retry' | 'rate_limited' | 'panic';
export interface ArtworkPass {
  processed: number;
  added: number;
  rateLimited: boolean;
  quotaReached: boolean;
  metadataCacheHits: number;
  imageCacheHits: number;
  paused: boolean;
  incomplete: boolean;
  panic: boolean;
}

export type ArtworkScanMode = 'manual' | 'automatic';
export type ArtworkScanState = 'running' | 'completed' | 'paused' | 'rate_limited' | 'incomplete' | 'failed';
export type ArtworkScanReason = 'quota' | 'window' | 'retry';
export interface ArtworkScan {
  mode: ArtworkScanMode;
  state: ArtworkScanState;
  processed: number;
  total: number;
  /** Recorded additions. A failed scan can have committed artwork before its last status write. */
  added: number;
  startedAt: string;
  finishedAt?: string;
  reason?: ArtworkScanReason;
}

interface StoredArtworkScan extends ArtworkScan {
  owner?: string;
}

export interface ArtworkScanStatus {
  paused: boolean;
  scan: ArtworkScan | null;
}

const HOUR_MS = 3_600_000;
const budgetKey = (now = Date.now()) => `artwork:enrichment:hour:${Math.floor(now / HOUR_MS)}`;

export interface ArtworkEnrichmentLease {
  token: string;
}

export async function claimArtworkEnrichmentLease(): Promise<ArtworkEnrichmentLease | null> {
  const token = randomBytes(16).toString('base64url');
  return await claimOwned(redis, ARTWORK_ENRICHMENT_JOB_KEY, ARTWORK_ENRICHMENT_LEASE_MS, token)
    ? { token } : null;
}

export async function releaseArtworkEnrichmentLease(lease: ArtworkEnrichmentLease): Promise<void> {
  await releaseClaim(redis, ARTWORK_ENRICHMENT_JOB_KEY, lease.token).catch(() => {});
}

async function renewArtworkEnrichmentLease(lease: ArtworkEnrichmentLease): Promise<void> {
  if (!await renewClaim(redis, ARTWORK_ENRICHMENT_JOB_KEY, lease.token, ARTWORK_ENRICHMENT_LEASE_MS)) {
    throw createError({ statusCode: 409, message: 'Artwork enrichment lease was lost' });
  }
}

function parseScan(raw: string | null): StoredArtworkScan | null {
  try {
    const value = JSON.parse(raw ?? 'null') as Partial<StoredArtworkScan> | null;
    if (!value || (value.mode !== 'manual' && value.mode !== 'automatic')
      || !['running', 'completed', 'paused', 'rate_limited', 'incomplete', 'failed'].includes(value.state ?? '')
      || !Number.isSafeInteger(value.processed) || !Number.isSafeInteger(value.total)
      || !Number.isSafeInteger(value.added) || typeof value.startedAt !== 'string') return null;
    if (value.reason !== undefined && value.reason !== 'quota' && value.reason !== 'window' && value.reason !== 'retry') return null;
    if (value.owner !== undefined && typeof value.owner !== 'string') return null;
    return value as StoredArtworkScan;
  } catch { return null; }
}

async function writeScan(scan: ArtworkScan, lease: ArtworkEnrichmentLease): Promise<void> {
  // Keep the last state across restarts, but only the current worker may
  // overwrite it. The claim token fences a late worker after a lease takeover.
  const wrote = await redis.eval(
    `if redis.call('get', KEYS[1]) == ARGV[1] then redis.call('set', KEYS[2], ARGV[2]); return 1 end return 0`,
    2,
    ARTWORK_ENRICHMENT_JOB_KEY,
    ARTWORK_ENRICHMENT_SCAN_KEY,
    lease.token,
    JSON.stringify({ ...scan, owner: lease.token }),
  ).catch(() => 0);
  if (wrote !== 1) throw createError({ statusCode: 409, message: 'Artwork enrichment lease was lost' });
}

export async function isArtworkEnrichmentPaused(): Promise<boolean> {
  return (await getSettingFresh(SETTINGS_KEYS.ARTWORK_ENRICHMENT_PAUSED)) === 'true';
}

export async function getArtworkScanStatus(): Promise<ArtworkScanStatus> {
  const [paused, state] = await Promise.all([
    isArtworkEnrichmentPaused(),
    redis.mget(ARTWORK_ENRICHMENT_SCAN_KEY, ARTWORK_ENRICHMENT_JOB_KEY),
  ]);
  const [rawScan, jobOwner] = state;
  const scan = parseScan(rawScan);
  if (!scan) return { paused, scan: null };
  const { owner: scanOwner, ...publicScan } = scan;
  return {
    paused,
    scan: scan.state === 'running' && (typeof scanOwner !== 'string' || scanOwner !== jobOwner)
      ? { ...publicScan, state: 'failed', finishedAt: new Date().toISOString() }
      : publicScan,
  };
}

export async function setArtworkEnrichmentPaused(paused: boolean): Promise<ArtworkScanStatus> {
  await setSetting(SETTINGS_KEYS.ARTWORK_ENRICHMENT_PAUSED, String(paused));
  return getArtworkScanStatus();
}

/** Honor an hourly batch already started by the previous scheduler during an upgrade. */
export async function artworkEnrichmentBusySeconds(): Promise<number | null> {
  const [current, previous] = await Promise.all([
    redis.pttl(ARTWORK_ENRICHMENT_JOB_KEY),
    redis.pttl(PREVIOUS_ARTWORK_LEASE_KEY),
  ]);
  const remaining = Math.max(current, previous);
  if (remaining === -2) return null;
  return remaining > 0 ? Math.ceil(remaining / 1000) : 1;
}

/**
 * Atomically consume one release only once we have selected it. Redis trouble
 * fails closed, avoiding a surprise bulk run while coordination is down.
 */
export type ArtworkBudgetReservation = 'reserved' | 'already_reserved' | 'exhausted' | 'lease_lost';

export async function consumeArtworkBudget(
  hourlyLimit: number,
  releaseId: string,
  lease: ArtworkEnrichmentLease,
): Promise<ArtworkBudgetReservation> {
  const script = `local owner = ARGV[1]
local limit = tonumber(ARGV[2])
local expiry = tonumber(ARGV[3])
if redis.call('get', KEYS[1]) ~= owner then return 3 end
local current=tonumber(redis.call('GET', KEYS[2]) or '0')
if redis.call('EXISTS', KEYS[3]) == 1 then return 2 end
if current >= limit then return 0 end
current=redis.call('INCR', KEYS[2])
if current == 1 then redis.call('PEXPIRE', KEYS[2], expiry) end
redis.call('PSETEX', KEYS[3], expiry, '1')
return 1`;
  const now = Date.now();
  const key = budgetKey(now);
  try {
    const result = await redis.eval(
      script,
      3,
      ARTWORK_ENRICHMENT_JOB_KEY,
      key,
      `${key}:release:${releaseId}`,
      lease.token,
      String(clampArtworkBatchLimit(hourlyLimit)),
      String(HOUR_MS - (now % HOUR_MS) + 60_000),
    );
    return result === 1 ? 'reserved' : result === 2 ? 'already_reserved' : result === 3 ? 'lease_lost' : 'exhausted';
  } catch {
    return 'exhausted';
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
    const title = await findTmdbTitle({ tmdbId: Number(id), kind: candidate.kind, artwork: 'any' });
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
  const operational = await redis.get(ARTWORK_ENRICHMENT_CURSOR_KEY).catch(() => null);
  // Existing installs retain their database cursor until the first successful
  // fenced write. An explicit Redis object is a deliberate wrap to the start.
  return parseCursor(operational ?? await getSetting(SETTINGS_KEYS.ARTWORK_ENRICHMENT_CURSOR));
}

async function writeCursor(cursor: ArtworkCursor | undefined, lease: ArtworkEnrichmentLease): Promise<void> {
  await renewArtworkEnrichmentLease(lease);
  const wrote = await redis.eval(
    `if redis.call('get', KEYS[1]) == ARGV[1] then redis.call('set', KEYS[2], ARGV[2]); return 1 end return 0`,
    2,
    ARTWORK_ENRICHMENT_JOB_KEY,
    ARTWORK_ENRICHMENT_CURSOR_KEY,
    lease.token,
    JSON.stringify(cursor ?? {}),
  ).catch(() => 0);
  if (wrote !== 1) throw createError({ statusCode: 409, message: 'Artwork enrichment lease was lost' });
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
    posterEligible: sql<boolean>`(${isNull(schema.torrents.poster)} and ${artworkHoldAbsent(schema.torrents.id, 'poster')})`,
    bannerEligible: sql<boolean>`(${isNull(schema.torrents.banner)} and ${artworkHoldAbsent(schema.torrents.id, 'banner')})`,
  }).from(schema.torrents)
    .innerJoin(schema.categories, eq(schema.categories.id, schema.torrents.categoryId))
    .where(and(
      eligibleArtwork(kinds, providers),
      ...(cursor ? [gt(schema.torrents.id, cursor.id)] : []),
    )).orderBy(asc(schema.torrents.id)).limit(1))[0];
  if (!row) return null;
  const kind = nativeTmdbKind(row.newznabId);
  if (!kind || !mayAutofillArtwork({ active: true, approved: true, current: null, newznabId: row.newznabId })) return null;
  const { posterEligible, bannerEligible, ...candidate } = row;
  return {
    ...candidate,
    kind,
    eligibleSlots: { poster: Boolean(posterEligible), banner: Boolean(bannerEligible) },
  };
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

async function nextCandidate(
  kinds: ArtworkKind[],
  providers: ArtworkProvider[],
  lease: ArtworkEnrichmentLease,
  cursor?: ArtworkCursor,
): Promise<Candidate | null> {
  let candidate = await findCandidate(kinds, providers, cursor);
  if (!candidate && cursor) {
    await writeCursor(undefined, lease);
    candidate = await findCandidate(kinds, providers);
  }
  return candidate;
}

type ProviderMatch = { provider: ArtworkProvider; id: string | number };
const metadataKey = ({ provider, id }: ProviderMatch, candidate: Candidate) => `artwork:${provider.key}:metadata:${candidate.kind}:${id}`;
const imageKey = ({ provider, id }: ProviderMatch, kind: ArtworkKind, candidate: Candidate) => `artwork:${provider.key}:image:${kind}:${candidate.kind}:${id}`;
const negativeKey = ({ provider, id }: ProviderMatch, kind: ArtworkKind, candidate: Candidate) => `artwork:${provider.key}:negative:${kind}:${candidate.kind}:${id}`;
const providerBackoffKey = (providerKey = 'tmdb') => `artwork:provider:${providerKey}:retry-after`;
const setLongestProviderBackoff = async (providerKey: string, seconds: number) => {
  const milliseconds = Math.max(1, Math.ceil(seconds * 1_000));
  await redis.eval(
    `local requested = tonumber(ARGV[1])
local existing = redis.call('pttl', KEYS[1])
if existing > requested then return existing end
redis.call('psetex', KEYS[1], requested, '1')
return requested`,
    1,
    providerBackoffKey(providerKey),
    String(milliseconds),
  ).catch(() => {});
};

async function providerBackoffActive(providerKey = 'tmdb'): Promise<boolean> {
  const milliseconds = await redis.pttl(providerBackoffKey(providerKey)).catch(() => -1);
  return milliseconds > 0;
}

/** Share pacing and the provider's cooldown between scheduled and manual requests. */
export async function requestArtworkFromProvider<T>(request: () => Promise<T>, providerKey = 'tmdb'): Promise<T> {
  if (await providerBackoffActive(providerKey)) {
    throw createError({ statusCode: 429, message: 'Artwork provider is temporarily rate-limited' });
  }
  await waitForProviderSlot(providerKey);
  // Another worker can receive a 429 while this worker waits its turn.
  if (await providerBackoffActive(providerKey)) {
    throw createError({ statusCode: 429, message: 'Artwork provider is temporarily rate-limited' });
  }
  try {
    return await request();
  } catch (error) {
    const response = error as { statusCode?: number; data?: { retryAfterSeconds?: number } };
    if (response.statusCode === 429) {
      const retry = response.data?.retryAfterSeconds ?? DEFAULT_RETRY_AFTER_SECONDS;
      await setLongestProviderBackoff(providerKey, retry);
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

async function storeIfStillEmpty(candidate: Candidate, kind: ArtworkKind, data: Buffer, lease: ArtworkEnrichmentLease): Promise<boolean> {
  const name = `${kind}-${randomBytes(8).toString('hex')}.webp`;
  return db.transaction(async tx => {
    await tx.execute(sql`select pg_advisory_xact_lock_shared(${PANIC_LOCK_ID})`);
    const [panic] = await tx.select().from(schema.panicState).limit(1);
    if (panic?.isEncrypted) throw createError({ statusCode: 423, message: 'Artwork enrichment is unavailable while panic mode is active' });
    // Take the same row lock as manual deletion. The following update then
    // sees any hold inserted by the editor that previously owned the lock.
    const [torrent] = await tx.select({
      id: schema.torrents.id,
      categoryId: schema.torrents.categoryId,
      newznabId: schema.categories.newznabId,
    }).from(schema.torrents)
      .innerJoin(schema.categories, eq(schema.categories.id, schema.torrents.categoryId))
      .where(eq(schema.torrents.id, candidate.id)).for('update');
    if (!torrent || torrent.categoryId !== candidate.categoryId || nativeTmdbKind(torrent.newznabId) !== candidate.kind) return false;
    await renewArtworkEnrichmentLease(lease);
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

async function enrichFromProvider(
  match: ProviderMatch,
  kind: ArtworkKind,
  candidate: Candidate,
  stats: ArtworkPass,
  lease: ArtworkEnrichmentLease,
): Promise<ArtworkResult> {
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
    return await storeIfStillEmpty(candidate, kind, data, lease) ? 'added' : 'skipped';
  } catch (error) {
    const status = (error as { statusCode?: number }).statusCode;
    if (status === 429) return 'rate_limited';
    if (status === 423) return 'panic';
    await redis.set(key, '1', 'EX', TRANSIENT_CACHE_SECONDS).catch(() => {});
    return 'retry';
  }
}

async function enrichKind(
  providers: ArtworkProvider[],
  kind: ArtworkKind,
  candidate: Candidate,
  stats: ArtworkPass,
  lease: ArtworkEnrichmentLease,
): Promise<ArtworkResult> {
  if (candidate[kind] || !candidate.eligibleSlots[kind]) return 'skipped';
  let rateLimited = false;
  let retry = false;
  for (const provider of providers) {
    const id = provider.exactId(candidate);
    if (!id) continue;
    const result = await enrichFromProvider({ provider, id }, kind, candidate, stats, lease);
    if (result === 'added') return result;
    if (result === 'panic') return result;
    rateLimited ||= result === 'rate_limited';
    retry ||= result === 'retry';
  }
  return rateLimited ? 'rate_limited' : retry ? 'retry' : 'skipped';
}

export async function artworkEnrichmentPanicActive(): Promise<boolean> {
  return (await db.select({ encrypted: schema.panicState.isEncrypted }).from(schema.panicState).limit(1))[0]?.encrypted === true;
}

/** Bounded queue pass. A release counts once even when both portrait and cover are filled. */
export async function runArtworkEnrichment(
  limit: number,
  hourlyLimit: number | undefined,
  mode: ArtworkScanMode,
  lease: ArtworkEnrichmentLease,
): Promise<ArtworkPass> {
  let target = 0;
  const stats: ArtworkPass = {
    processed: 0, added: 0, rateLimited: false, quotaReached: false,
    metadataCacheHits: 0, imageCacheHits: 0, paused: false, incomplete: false, panic: false,
  };
  const startedAt = new Date().toISOString();
  let leaseFailure: unknown;
  let renewal: Promise<void> | undefined;
  const keepLeaseAlive = () => {
    if (!renewal) {
      renewal = renewArtworkEnrichmentLease(lease)
        .catch(error => { leaseFailure = error; })
        .finally(() => { renewal = undefined; });
    }
    return renewal;
  };
  const assertLease = async () => {
    if (leaseFailure) throw leaseFailure;
    await keepLeaseAlive();
    if (leaseFailure) throw leaseFailure;
  };
  const renewalTimer = setInterval(() => { void keepLeaseAlive(); }, LEASE_RENEW_INTERVAL_MS);
  renewalTimer.unref?.();
  const updateScan = async (state: ArtworkScanState, finished = false, reason?: ArtworkScanReason) => {
    await assertLease();
    await writeScan({
      mode, state, processed: stats.processed, total: target, added: stats.added, startedAt,
      ...(finished ? { finishedAt: new Date().toISOString() } : {}),
      ...(reason ? { reason } : {}),
    }, lease);
  };
  try {
    await assertLease();
    if (await isArtworkEnrichmentPaused()) {
      stats.paused = true;
      await updateScan('paused', true);
      return stats;
    }
    if (await artworkEnrichmentPanicActive()) {
      stats.panic = true;
      await updateScan('failed', true);
      return stats;
    }
    const settings = await getArtworkEnrichmentSettings();
    const providers = await activeArtworkProviders();
    const kinds = selectedArtworkKinds(settings);
    const budget = hourlyLimit ?? settings.rateLimit;
    if (kinds.length === 0 || providers.length === 0) {
      await updateScan('completed', true);
      return stats;
    }
    const exhausted = Number(await redis.get(budgetKey())) >= budget;
    if (exhausted) {
      stats.quotaReached = true;
      await updateScan('incomplete', true, 'quota');
      return stats;
    }
    if ((await Promise.all(providers.map(provider => providerBackoffActive(provider.key)))).every(Boolean)) {
      stats.rateLimited = true;
      await updateScan('rate_limited', true);
      return stats;
    }
    const window = await db.select({ id: schema.torrents.id }).from(schema.torrents)
      .innerJoin(schema.categories, eq(schema.categories.id, schema.torrents.categoryId))
      .where(eligibleArtwork(kinds, providers)).limit(clampArtworkBatchLimit(limit));
    target = window.length;
    if (!target && mode === 'automatic') {
      await updateScan('completed', true);
      return stats;
    }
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
      if (await artworkEnrichmentPanicActive()) {
        stats.panic = true;
        await updateScan('failed', true);
        return stats;
      }
      await assertLease();
      const candidate = await nextCandidate(kinds, providers, lease, cursor);
      if (!candidate || seen.has(candidate.id)) break;
      seen.add(candidate.id);
      const reservation = await consumeArtworkBudget(budget, candidate.id, lease);
      if (reservation === 'lease_lost') {
        throw createError({ statusCode: 409, message: 'Artwork enrichment lease was lost' });
      }
      if (reservation === 'exhausted') {
        stats.quotaReached = true;
        stats.incomplete = true;
        await updateScan('incomplete', true, 'quota');
        return stats;
      }
      if (reservation === 'already_reserved') {
        cursor = { id: candidate.id };
        await writeCursor(cursor, lease);
        continue;
      }
      for (const kind of kinds) {
        const result = await enrichKind(providers, kind, candidate, stats, lease);
        if (result === 'added') stats.added++;
        if (result === 'panic') {
          stats.panic = true;
          await updateScan('failed', true);
          return stats;
        }
        if (result === 'retry') {
          stats.incomplete = true;
          await updateScan('incomplete', true, 'retry');
          return stats;
        }
        if (result === 'rate_limited') {
          stats.rateLimited = true;
          await updateScan('rate_limited', true);
          return stats;
        }
      }
      cursor = { id: candidate.id };
      stats.processed++;
      await writeCursor(cursor, lease);
      await updateScan('running');
    }
    stats.paused = await isArtworkEnrichmentPaused();
    const exhaustedWindow = stats.processed < target;
    stats.incomplete = exhaustedWindow && !stats.paused;
    await updateScan(
      stats.paused ? 'paused' : stats.incomplete ? 'incomplete' : 'completed',
      true,
      stats.incomplete ? 'window' : undefined,
    );
    return stats;
  } catch (error) {
    await updateScan('failed', true).catch(() => {});
    throw error;
  } finally {
    clearInterval(renewalTimer);
    await renewal;
    if (leaseFailure) throw leaseFailure;
  }
}
