import { isDemoMode } from './demo';
import { DEFAULT_AUTH_SUBTITLE, resolveSiteLogo } from '../../shared/utils/brand';
import { and, eq, inArray, sql } from 'drizzle-orm';
import { type DescriptionPolicy, parseDescriptionPolicy } from '../../shared/utils/descriptionPolicy';
import { parseAppearance, type Appearance } from '../../shared/utils/appearance';
import { clampArtworkBatchLimit, DEFAULT_ARTWORK_CREDITS_VISIBLE } from '../../shared/utils/artworkEnrichment';
import { CANARY_SETTING, parseCanary, type WarrantCanary } from '../../shared/utils/canary';
import { db } from '../db';
import { settings } from '../db/schema';
import { invalidateTracker } from '../tracker/client';
import pkg from '../../package.json';
import { parseNoRolePermissions, type NoRolePermissions } from '../../shared/utils/noRolePermissions';
import {
  isFreeleechActive,
  type FreeleechState,
} from '../../shared/utils/freeleech';
import {
  DEFAULT_FOOTER_ICON_SIZE,
  DEFAULT_FOOTER_LINKS,
  parseFooterIconSize,
  parseFooterLinks,
  refreshExpiredInvites,
  type FooterLink,
} from '../../shared/utils/footerLinks';
import {
  parsePaidRegistration,
  type PaidRegistrationConfig,
} from '../../shared/utils/paidRegistration';

/**
 * Check if HTML content is effectively empty (just empty tags like <p></p> or whitespace)
 */
function isEmptyHtml(html: string | null): boolean {
  if (!html) return true;
  // Strip all HTML tags and check if anything meaningful remains
  const textContent = html.replace(/<[^>]*>/g, '').trim();
  return textContent.length === 0;
}

export const SETTINGS_KEYS = {
  REGISTRATION_OPEN: 'registration_open',
  MEDIA_PLAYER: 'media_player',
  MIN_RATIO: 'min_ratio',
  STARTER_UPLOAD: 'starter_upload',
  HNR_ENABLED: 'hnr_enabled',
  HNR_REQUIRED_SEED_TIME: 'hnr_required_seed_time',
  HNR_GRACE_PERIOD: 'hnr_grace_period',
  INVITE_ENABLED: 'invite_enabled',
  DEFAULT_INVITES: 'default_invites',
  SITE_NAME: 'site_name',
  SITE_LOGO: 'site_logo',
  SITE_LOGO_IMAGE: 'site_logo_image',
  SITE_FAVICON: 'site_favicon',
  SITE_SUBTITLE: 'site_subtitle',
  SITE_NAME_COLOR: 'site_name_color',
  SITE_NAME_BOLD: 'site_name_bold',
  // Extended branding
  AUTH_TITLE: 'auth_title',
  AUTH_SUBTITLE: 'auth_subtitle',
  FOOTER_TEXT: 'footer_text',
  FOOTER_LINKS: 'footer_links', // JSON array of { icon, label, url }
  FOOTER_ICON_SIZE: 'footer_icon_size', // icon size in px (12-32)
  FOOTER_TAGLINE: 'footer_tagline',
  PAGE_TITLE_SUFFIX: 'page_title_suffix',
  WELCOME_MESSAGE: 'welcome_message',
  SITE_RULES: 'site_rules',
  MCP_PANIC_GENERATION: 'mcp_panic_generation',
  ANNOUNCEMENT_VERSION: 'announcement_version',
  ANNOUNCEMENT_ENABLED: 'announcement_enabled',
  ANNOUNCEMENT_MESSAGE: 'announcement_message',
  ANNOUNCEMENT_TYPE: 'announcement_type',
  // Homepage content
  HERO_TITLE: 'hero_title',
  HERO_SUBTITLE: 'hero_subtitle',
  STATUS_BADGE_TEXT: 'status_badge_text',
  FEATURE_1_TITLE: 'feature_1_title',
  FEATURE_1_DESC: 'feature_1_desc',
  FEATURE_2_TITLE: 'feature_2_title',
  FEATURE_2_DESC: 'feature_2_desc',
  FEATURE_3_TITLE: 'feature_3_title',
  FEATURE_3_DESC: 'feature_3_desc',
  // Bonus points & shop (issue #48)
  TROPHIES_ENABLED: 'trophies_enabled',
  BONUS_ENABLED: 'bonus_enabled',
  BONUS_POINTS_PER_SEED_DAY: 'bonus_points_per_seed_day',
  BONUS_MAX_SEEDING_TORRENTS: 'bonus_max_seeding_torrents',
  BONUS_POINTS_PER_UPLOAD: 'bonus_points_per_upload',
  BOUNTY_MIN_POINTS: 'bounty_min_points',
  // JSON object of per-kind profile cosmetic visibility flags. Missing means
  // every cosmetic remains visible, which preserves existing installations.
  PROFILE_COSMETICS: 'profile_cosmetics',
  // Seed streaks & quests (issue #265)
  STREAKS_MODE: 'streaks_mode',
  STREAKS_RESUME_MODE: 'streaks_resume_mode',
  QUESTS_AUTO_CLAIM: 'quests_auto_claim',
  STREAK_THRESHOLD_SECONDS: 'streak_threshold_seconds',
  STREAK_MILESTONE_LADDER: 'streak_milestone_ladder',
  // Global freeleech
  FREELEECH_ENABLED: 'freeleech_enabled',
  FREELEECH_UNTIL: 'freeleech_until',
  // How long a member's token lasts on a torrent
  FREELEECH_TOKEN_HOURS: 'freeleech_token_hours',
  // Legacy disk uploads copied into the database (done once, by any node)
  UPLOADS_IMPORTED: 'uploads_imported',
  // Shoutbox
  WATCHLIST_ENABLED: 'watchlist_enabled',
  SHOUTBOX_ENABLED: 'shoutbox_enabled',
  SHOUTBOX_SEEDED: 'shoutbox_seeded',
  // JSON: the channel where new torrents are announced, and since when
  SHOUTBOX_RELEASES: 'shoutbox_releases',
  // Moderation safeguards (on by default)
  SLUR_FILTER_ENABLED: 'slur_filter_enabled',
  SLUR_FILTER_WORDS: 'slur_filter_words', // extra words, one per line
  MULTI_ACCOUNT_GUARD: 'multi_account_guard',
  // Links and images to other sites in descriptions: JSON (shared/utils/descriptionPolicy.ts)
  DESCRIPTION_POLICY: 'description_policy',
  // Staff tools closed to moderators and admins without two-factor (off by default)
  STAFF_TWO_FACTOR_REQUIRED: 'staff_two_factor_required',
  // Baseline permissions for members without a custom role. Absent preserves the historic permissive defaults.
  NO_ROLE_PERMISSIONS: 'no_role_permissions',
  // Role id given at sign-up. Absent or empty: no role
  DEFAULT_ROLE: 'default_role',
  // Theme, fonts, login design, images, text overrides (shared/utils/appearance.ts)
  APPEARANCE: 'appearance',
  // Paid sign-up: JSON (shared/utils/paidRegistration.ts)
  PAID_REGISTRATION: 'paid_registration',
  // Warrant canary: JSON (shared/utils/canary.ts). Absent: no canary
  WARRANT_CANARY: CANARY_SETTING,
  // Panic watchdog: JSON (shared/utils/panicWatchdog.ts). Absent: off
  PANIC_WATCHDOG: 'panic_watchdog',
  // Telegram bot (shared/utils/telegram.ts): choices, and the last torrent posted
  TELEGRAM: 'telegram',
  TELEGRAM_STATE: 'telegram_state',
  // Optional background artwork enrichment. Both remain disabled until an
  // administrator explicitly enables them.
  ARTWORK_ENRICHMENT_POSTERS: 'artwork_enrichment_posters',
  ARTWORK_ENRICHMENT_BANNERS: 'artwork_enrichment_banners',
  ARTWORK_ENRICHMENT_RATE_LIMIT: 'artwork_enrichment_rate_limit',
  ARTWORK_CREDITS_VISIBLE: 'artwork_credits_visible',
  ANILIST_POSTERS: 'anilist_posters',
  TVMAZE_POSTERS: 'tvmaze_posters',
  TVMAZE_CREDIT: 'tvmaze_credit',
  TMDB_ADMIN_CREDENTIAL: 'tmdb_admin_credential',
  // A durable administrative stop. The worker reads this fresh between
  // releases so a pause never waits for the one-minute settings cache.
  ARTWORK_ENRICHMENT_PAUSED: 'artwork_enrichment_paused',
  // Scheduler cursor, kept separately from the public configuration.
  ARTWORK_ENRICHMENT_CURSOR: 'artwork_enrichment_cursor',
} as const;

const settingsCache = new Map<
  string,
  { value: string | null; timestamp: number }
>();
const CACHE_TTL = 60000; // 1 minute cache for settings
// The appearance names an uploaded file that is deleted when it is replaced:
// other app processes must not serve its old address for a minute
const APPEARANCE_TTL = 5000;

/** The pool, or the transaction the caller is in */
export type SettingsTransaction = Parameters<Parameters<typeof db.transaction>[0]>[0];
export type SettingsExecutor = typeof db | SettingsTransaction;

// One read per key at a time: callers arriving while it runs share its answer
const pendingReads = new Map<string, Promise<string | null>>();

// Bumped at every write of a key: a read that started before the write must
// not put what it saw back in the cache (a removed warrant canary would be
// served as valid for another minute)
const generations = new Map<string, number>();

let settingsRevision = 0;
export function localSettingsRevision() {
  return settingsRevision;
}

/**
 * Drop what this process remembers of a setting. Done by every write here.
 * Call it after commit when the write went through a transaction.
 */
export function forgetSetting(key: string): void {
  settingsRevision++;
  generations.set(key, (generations.get(key) ?? 0) + 1);
  settingsCache.delete(key);
  pendingReads.delete(key);
}

async function readSetting(key: string, executor: SettingsExecutor): Promise<string | null> {
  const generation = generations.get(key) ?? 0;
  const result = await executor
    .select()
    .from(settings)
    .where(eq(settings.key, key))
    .limit(1);

  const value = result[0]?.value ?? null;
  if ((generations.get(key) ?? 0) === generation) {
    settingsCache.set(key, { value, timestamp: Date.now() });
  }
  return value;
}

/**
 * Read a setting from the database, ignoring and leaving alone the cache: for
 * the few answers that must not lag behind a write made by another app node.
 */
export async function getSettingFresh(
  key: string,
  executor: SettingsExecutor = db
): Promise<string | null> {
  return (await getSettingRow(key, executor))?.value ?? null;
}

export async function getSettingRow(key: string, executor: SettingsExecutor = db) {
  const [row] = await executor.select().from(settings).where(eq(settings.key, key)).limit(1);
  return row;
}

// Older versions can change the active policy without updating the resume
// preference. Only trust a preference saved together with the current pause.
export async function questResumePreference(tx: SettingsTransaction) {
  const { STREAKS_MODE, STREAKS_RESUME_MODE } = SETTINGS_KEYS;
  const rows = await tx.select().from(settings).where(inArray(settings.key, [STREAKS_MODE, STREAKS_RESUME_MODE]));
  const saved = rows.find(row => row.key === STREAKS_RESUME_MODE);
  if (!saved) return null;
  const mode = rows.find(row => row.key === STREAKS_MODE);
  if (mode?.updatedAt.getTime() !== saved.updatedAt.getTime()) {
    throw createError({ statusCode: 409, message: 'Select a reward mode in quest settings before resuming.' });
  }
  return saved.value;
}

/** Read related flags from one database snapshot, including on a second replica. */
export async function getSettingsFresh(keys: string[], executor: SettingsExecutor = db) {
  const rows = await executor.select({ key: settings.key, value: settings.value })
    .from(settings).where(inArray(settings.key, keys));
  return new Map(rows.map(row => [row.key, row.value]));
}

/**
 * Get a setting value.
 *
 * Inside a transaction, pass it as `executor`: the read then uses the
 * connection the transaction already holds. Asking the pool for a second one
 * while holding the first freezes everything once every connection is held
 * that way (enough concurrent logins when the cache has expired), and nothing
 * frees them.
 */
export async function getSetting(
  key: string,
  executor: SettingsExecutor = db
): Promise<string | null> {
  const cached = settingsCache.get(key);
  if (cached && Date.now() - cached.timestamp < (key === SETTINGS_KEYS.APPEARANCE ? APPEARANCE_TTL : CACHE_TTL)) {
    return cached.value;
  }
  if (executor !== db) return readSetting(key, executor);

  let read = pendingReads.get(key);
  if (!read) {
    const started: Promise<string | null> = readSetting(key, db).finally(() => {
      if (pendingReads.get(key) === started) pendingReads.delete(key);
    });
    read = started;
    pendingReads.set(key, read);
  }
  return read;
}

/**
 * Set a setting value. Inside a transaction, pass it as `executor` and call
 * forgetSetting after the commit.
 */
export async function setSetting(
  key: string,
  value: string,
  executor: SettingsExecutor = db,
  updatedAt = new Date()
): Promise<void> {
  await executor
    .insert(settings)
    .values({ key, value, updatedAt })
    .onConflictDoUpdate({
      target: settings.key,
      set: { value, updatedAt },
    });

  // Invalidate cache
  forgetSetting(key);
  invalidateTracker('settings');
}

/**
 * Write a setting only if it still holds `previous`. False when someone else
 * changed it meanwhile: nothing is written.
 */
export async function replaceSetting(key: string, previous: string, value: string): Promise<boolean> {
  const written = await db
    .update(settings)
    .set({ value, updatedAt: new Date() })
    .where(and(eq(settings.key, key), eq(settings.value, previous)))
    .returning({ key: settings.key });
  forgetSetting(key);
  return written.length > 0;
}

/**
 * Write several settings atomically (all or nothing)
 */
export async function setSettings(values: Record<string, string>): Promise<void> {
  const now = new Date();
  await db.transaction(async (tx) => {
    for (const [key, value] of Object.entries(values)) {
      await tx
        .insert(settings)
        .values({ key, value, updatedAt: now })
        .onConflictDoUpdate({
          target: settings.key,
          set: { value, updatedAt: now },
        });
    }
  });

  for (const key of Object.keys(values)) forgetSetting(key);
  invalidateTracker('settings');
}

/**
 * Remove a setting so its getter falls back to the default. Inside a
 * transaction, pass it as `executor` and call forgetSetting after the commit.
 */
export async function deleteSetting(key: string, executor: SettingsExecutor = db): Promise<void> {
  await executor.delete(settings).where(eq(settings.key, key));
  forgetSetting(key);
}

/**
 * Check if registration is open
 */
export async function isRegistrationOpen(): Promise<boolean> {
  const value = await getSetting(SETTINGS_KEYS.REGISTRATION_OPEN);
  // Default to closed if not set
  return value === 'true';
}

/**
 * Set registration status
 */
export async function setRegistrationOpen(open: boolean): Promise<void> {
  await setSetting(SETTINGS_KEYS.REGISTRATION_OPEN, open ? 'true' : 'false');
}

/**
 * Get minimum ratio requirement
 */
export async function getMinRatio(): Promise<number> {
  const value = await getSetting(SETTINGS_KEYS.MIN_RATIO);
  return value ? parseFloat(value) : 0;
}

/**
 * Get starter upload credit in bytes
 */
export async function getStarterUpload(): Promise<number> {
  const value = await getSetting(SETTINGS_KEYS.STARTER_UPLOAD);
  return value ? parseInt(value, 10) : 0;
}

/** Hateful words masked in public text (on by default) */
export async function isSlurFilterEnabled(): Promise<boolean> {
  return (await getSetting(SETTINGS_KEYS.SLUR_FILTER_ENABLED)) !== 'false';
}

export async function getSlurFilterWords(): Promise<string> {
  return (await getSetting(SETTINGS_KEYS.SLUR_FILTER_WORDS)) ?? '';
}

/** Accounts sharing an IP with another one are held until staff review (on by default) */
export async function isMultiAccountGuardEnabled(executor?: SettingsExecutor): Promise<boolean> {
  return (await getSetting(SETTINGS_KEYS.MULTI_ACCOUNT_GUARD, executor)) !== 'false';
}

/**
 * What descriptions may link to and load from other sites. Blocked by
 * default, outside the trusted hosts (admin Security tab).
 */
export async function getDescriptionPolicy(): Promise<DescriptionPolicy> {
  return parseDescriptionPolicy(await getSetting(SETTINGS_KEYS.DESCRIPTION_POLICY));
}

export async function setDescriptionPolicy(policy: DescriptionPolicy): Promise<void> {
  await setSetting(SETTINGS_KEYS.DESCRIPTION_POLICY, JSON.stringify(policy));
}

/**
 * Whether moderators and admins must have two-factor authentication on to use
 * the staff tools. Off by default: on, it would lock every existing staff
 * member out of them until they set it up.
 */
export async function isStaffTwoFactorRequired(executor: SettingsExecutor = db): Promise<boolean> {
  return (await getSetting(SETTINGS_KEYS.STAFF_TWO_FACTOR_REQUIRED, executor)) === 'true';
}

export async function setStaffTwoFactorRequired(required: boolean): Promise<void> {
  await setSetting(SETTINGS_KEYS.STAFF_TWO_FACTOR_REQUIRED, required ? 'true' : 'false');
}

export async function getNoRolePermissions(): Promise<NoRolePermissions> {
  return parseNoRolePermissions(await getSettingFresh(SETTINGS_KEYS.NO_ROLE_PERMISSIONS));
}

export async function setNoRolePermissions(permissions: NoRolePermissions): Promise<void> {
  await setSetting(SETTINGS_KEYS.NO_ROLE_PERMISSIONS, JSON.stringify(permissions));
}

export function shoutboxAllowed(value: string | null | undefined) {
  return !isDemoMode() && value !== 'false';
}

/** Check the committed setting, including for polls on another replica. */
export async function isShoutboxEnabled(): Promise<boolean> {
  return shoutboxAllowed(await getSettingFresh(SETTINGS_KEYS.SHOUTBOX_ENABLED));
}

/**
 * Check if HnR tracking is enabled
 */
export async function isHnrEnabled(): Promise<boolean> {
  const value = await getSetting(SETTINGS_KEYS.HNR_ENABLED);
  return value === 'true';
}

/**
 * Get required seed time for HnR (in seconds, default 24h)
 */
export async function getHnrRequiredSeedTime(): Promise<number> {
  const value = await getSetting(SETTINGS_KEYS.HNR_REQUIRED_SEED_TIME);
  return value ? parseInt(value, 10) : 86400;
}

/**
 * Get HnR grace period (in seconds, default 72h)
 */
export async function getHnrGracePeriod(): Promise<number> {
  const value = await getSetting(SETTINGS_KEYS.HNR_GRACE_PERIOD);
  return value ? parseInt(value, 10) : 259200;
}

/**
 * Check if invitation system is enabled
 */
export async function isInviteEnabled(): Promise<boolean> {
  const value = await getSetting(SETTINGS_KEYS.INVITE_ENABLED);
  return value === 'true';
}

/**
 * Get default number of invites for new users
 */
export async function getDefaultInvites(): Promise<number> {
  const value = await getSetting(SETTINGS_KEYS.DEFAULT_INVITES);
  return value ? parseInt(value, 10) : 2;
}

/**
 * Get site name (for branding)
 */
export async function getSiteName(): Promise<string> {
  const value = await getSetting(SETTINGS_KEYS.SITE_NAME);
  return isEmptyHtml(value) ? 'TRACKARR' : value!;
}

/**
 * Get site logo icon name
 */
export async function getSiteLogo(): Promise<string> {
  const value = await getSetting(SETTINGS_KEYS.SITE_LOGO);
  return resolveSiteLogo(value);
}

/**
 * Get site logo image URL (custom uploaded image)
 */
export async function getSiteLogoImage(): Promise<string | null> {
  const value = await getSetting(SETTINGS_KEYS.SITE_LOGO_IMAGE);
  return value || null;
}

/**
 * Get site favicon URL (custom uploaded favicon)
 */
export async function getSiteFavicon(): Promise<string | null> {
  const value = await getSetting(SETTINGS_KEYS.SITE_FAVICON);
  return value || null;
}

/**
 * Get site subtitle (displayed below site name)
 */
export async function getSiteSubtitle(): Promise<string> {
  const value = await getSetting(SETTINGS_KEYS.SITE_SUBTITLE);
  return isEmptyHtml(value) ? `v${pkg.version}` : value!;
}

/**
 * Get site name color
 */
export async function getSiteNameColor(): Promise<string | null> {
  const value = await getSetting(SETTINGS_KEYS.SITE_NAME_COLOR);
  return value || null;
}

/**
 * Check if site name should be bold
 */
export async function isSiteNameBold(): Promise<boolean> {
  const value = await getSetting(SETTINGS_KEYS.SITE_NAME_BOLD);
  // Default to true if not set
  return value !== 'false';
}

/**
 * Get auth page title (login/register)
 */
export async function getAuthTitle(): Promise<string> {
  const value = await getSetting(SETTINGS_KEYS.AUTH_TITLE);
  return isEmptyHtml(value) ? '' : value!;
}

/**
 * Get auth page subtitle (login/register)
 */
export async function getAuthSubtitle(): Promise<string> {
  const value = await getSetting(SETTINGS_KEYS.AUTH_SUBTITLE);
  return isEmptyHtml(value) ? DEFAULT_AUTH_SUBTITLE : value!;
}

/**
 * Get footer text
 */
export async function getFooterText(): Promise<string> {
  const value = await getSetting(SETTINGS_KEYS.FOOTER_TEXT);
  return isEmptyHtml(value) ? '' : value!;
}

/**
 * Get page title suffix
 */
export async function getPageTitleSuffix(): Promise<string> {
  const value = await getSetting(SETTINGS_KEYS.PAGE_TITLE_SUFFIX);
  return value || '';
}

/**
 * Get welcome message (rich text HTML)
 */
export async function getWelcomeMessage(): Promise<string> {
  const value = await getSetting(SETTINGS_KEYS.WELCOME_MESSAGE);
  return value || '';
}

/**
 * Get site rules (rich text HTML)
 */
export async function getSiteRules(): Promise<string> {
  const value = await getSetting(SETTINGS_KEYS.SITE_RULES);
  return value || '';
}

/**
 * Check if announcement is enabled
 */
export async function isAnnouncementEnabled(): Promise<boolean> {
  const value = await getSetting(SETTINGS_KEYS.ANNOUNCEMENT_ENABLED);
  return value === 'true';
}

/**
 * Get announcement message
 */
export async function getAnnouncementMessage(): Promise<string> {
  const value = await getSetting(SETTINGS_KEYS.ANNOUNCEMENT_MESSAGE);
  return value || '';
}

/**
 * Get announcement type (info, warning, error)
 */
export async function getAnnouncementType(): Promise<
  'info' | 'warning' | 'error'
> {
  const value = await getSetting(SETTINGS_KEYS.ANNOUNCEMENT_TYPE);
  if (value === 'warning' || value === 'error') return value;
  return 'info';
}

// ============================================================================
// Homepage Content
// ============================================================================

/**
 * Get hero title
 */
export async function getHeroTitle(): Promise<string> {
  const value = await getSetting(SETTINGS_KEYS.HERO_TITLE);
  return value || 'Trackarr';
}

/**
 * Get hero subtitle
 */
export async function getHeroSubtitle(): Promise<string> {
  const value = await getSetting(SETTINGS_KEYS.HERO_SUBTITLE);
  return (
    value ||
    'High-performance, minimalist P2P tracking engine. Search through our indexed database of verified torrents.'
  );
}

/**
 * Get status badge text
 */
export async function getStatusBadgeText(): Promise<string> {
  const value = await getSetting(SETTINGS_KEYS.STATUS_BADGE_TEXT);
  return value || 'Tracker Online & Operational';
}

/**
 * Get feature 1 title
 */
export async function getFeature1Title(): Promise<string> {
  const value = await getSetting(SETTINGS_KEYS.FEATURE_1_TITLE);
  return value || 'High Performance';
}

/**
 * Get feature 1 description
 */
export async function getFeature1Desc(): Promise<string> {
  const value = await getSetting(SETTINGS_KEYS.FEATURE_1_DESC);
  return (
    value ||
    'Built with Node.js and Redis for sub-millisecond response times and high concurrency support.'
  );
}

/**
 * Get feature 2 title
 */
export async function getFeature2Title(): Promise<string> {
  const value = await getSetting(SETTINGS_KEYS.FEATURE_2_TITLE);
  return value || 'Multi-Protocol';
}

/**
 * Get feature 2 description
 */
export async function getFeature2Desc(): Promise<string> {
  const value = await getSetting(SETTINGS_KEYS.FEATURE_2_DESC);
  return (
    value ||
    'Supports HTTP, UDP, and WebSocket protocols for maximum compatibility with all BitTorrent clients.'
  );
}

/**
 * Get feature 3 title
 */
export async function getFeature3Title(): Promise<string> {
  const value = await getSetting(SETTINGS_KEYS.FEATURE_3_TITLE);
  return value || 'Open Source';
}

/**
 * Get feature 3 description
 */
export async function getFeature3Desc(): Promise<string> {
  const value = await getSetting(SETTINGS_KEYS.FEATURE_3_DESC);
  return (
    value ||
    'Fully transparent and community-driven. Designed for privacy and efficiency in the P2P ecosystem.'
  );
}

// ============================================================================
// Bonus points (issue #48)
// ============================================================================

export interface BonusSettings {
  enabled: boolean;
  /** Points per seeded torrent per 24h of seeding */
  pointsPerSeedDay: number;
  /** Max torrents earning seeding points at the same time */
  maxSeedingTorrents: number;
  /** Points when an upload gets approved */
  pointsPerUpload: number;
  /** Minimum points to open a bounty (contributions: at least 1) */
  bountyMinPoints: number;
}

function parseNumberSetting(value: string | null, fallback: number): number {
  const n = value === null ? NaN : Number(value);
  return Number.isFinite(n) && n >= 0 ? n : fallback;
}

export async function getBonusSettings(executor?: SettingsExecutor): Promise<BonusSettings> {
  const [enabled, perSeedDay, maxSeeding, perUpload, bountyMin] =
    await Promise.all([
      getSetting(SETTINGS_KEYS.BONUS_ENABLED, executor),
      getSetting(SETTINGS_KEYS.BONUS_POINTS_PER_SEED_DAY, executor),
      getSetting(SETTINGS_KEYS.BONUS_MAX_SEEDING_TORRENTS, executor),
      getSetting(SETTINGS_KEYS.BONUS_POINTS_PER_UPLOAD, executor),
      getSetting(SETTINGS_KEYS.BOUNTY_MIN_POINTS, executor),
    ]);

  return {
    enabled: enabled !== 'false', // On by default
    pointsPerSeedDay: parseNumberSetting(perSeedDay, 10),
    maxSeedingTorrents: Math.floor(parseNumberSetting(maxSeeding, 100)),
    pointsPerUpload: parseNumberSetting(perUpload, 25),
    bountyMinPoints: parseNumberSetting(bountyMin, 100),
  };
}

// ============================================================================
// Global freeleech
// ============================================================================

function freeleechState(enabled?: string | null, until?: string | null): FreeleechState & { active: boolean } {
  const state: FreeleechState = {
    enabled: enabled === 'true',
    until: until || null,
  };
  return { ...state, active: isFreeleechActive(state) };
}

export async function getFreeleechState() {
  const [enabled, until] = await Promise.all([
    getSetting(SETTINGS_KEYS.FREELEECH_ENABLED),
    getSetting(SETTINGS_KEYS.FREELEECH_UNTIL),
  ]);
  return freeleechState(enabled, until);
}

/** Past the one-minute cache: another app node may just have switched it on */
export async function getFreeleechStateFresh() {
  const { FREELEECH_ENABLED, FREELEECH_UNTIL } = SETTINGS_KEYS;
  const values = await getSettingsFresh([FREELEECH_ENABLED, FREELEECH_UNTIL]);
  return freeleechState(values.get(FREELEECH_ENABLED), values.get(FREELEECH_UNTIL));
}

// ============================================================================
// Footer
// ============================================================================

/** Footer links; defaults until an admin saves their own (even an empty list) */
export async function getFooterLinks(): Promise<FooterLink[]> {
  const value = await getSetting(SETTINGS_KEYS.FOOTER_LINKS);
  if (value === null) return DEFAULT_FOOTER_LINKS;
  try {
    const links = parseFooterLinks(JSON.parse(value));
    return links ? refreshExpiredInvites(links) : DEFAULT_FOOTER_LINKS;
  } catch {
    return DEFAULT_FOOTER_LINKS;
  }
}

/** Footer icon size in pixels; the default when unset or invalid */
export async function getFooterIconSize(): Promise<number> {
  const value = await getSetting(SETTINGS_KEYS.FOOTER_ICON_SIZE);
  return parseFooterIconSize(value) ?? DEFAULT_FOOTER_ICON_SIZE;
}

/**
 * Footer tagline: null = default translated text, '' = hidden
 */
export async function getFooterTagline(): Promise<string | null> {
  return getSetting(SETTINGS_KEYS.FOOTER_TAGLINE);
}

/**
 * Warrant canary, or null when none is published (shared/utils/canary.ts)
 */
export async function getWarrantCanary(): Promise<WarrantCanary | null> {
  return parseCanary(await getSetting(SETTINGS_KEYS.WARRANT_CANARY));
}

/**
 * The same, read from the database: for the canary page, where a statement
 * withdrawn through another app node must be gone at once, not a minute later
 */
export async function getWarrantCanaryFresh(): Promise<WarrantCanary | null> {
  return parseCanary(await getSettingFresh(SETTINGS_KEYS.WARRANT_CANARY));
}

/**
 * Site appearance; every section falls back to its default
 */
export async function getAppearance(): Promise<Appearance> {
  return parseAppearance(await getSetting(SETTINGS_KEYS.APPEARANCE));
}

/**
 * Read the appearance to change it, one writer at a time: every writer stores
 * the whole document. Held until the end of the transaction. An advisory lock
 * also covers the first save, when there is no row to lock yet.
 */
export async function lockAppearance(tx: SettingsTransaction): Promise<Appearance> {
  await tx.execute(sql`select pg_advisory_xact_lock(7202666)`);
  return parseAppearance(await getSettingFresh(SETTINGS_KEYS.APPEARANCE, tx));
}

/** The home page exactly as stored, including what this version cannot read */
function storedHome(raw: string | null): unknown {
  try {
    const value: unknown = JSON.parse(raw ?? 'null');
    return value && typeof value === 'object' && 'home' in value ? value.home : undefined;
  } catch {
    return undefined;
  }
}

/**
 * Change everything but the home page without losing a concurrent change. The
 * home page is written back untouched: a newer version may have published it.
 * Only PUT /api/admin/appearance/home replaces it.
 */
export async function updateAppearance(
  change: (current: Appearance) => Appearance
): Promise<{ current: Appearance; next: Appearance }> {
  const result = await db.transaction(async (tx) => {
    const current = await lockAppearance(tx);
    const next = change(current);
    const home = storedHome(await getSettingFresh(SETTINGS_KEYS.APPEARANCE, tx));
    await setSetting(SETTINGS_KEYS.APPEARANCE, JSON.stringify(home === undefined ? next : { ...next, home }), tx);
    return { current, next };
  });
  forgetSetting(SETTINGS_KEYS.APPEARANCE);
  return result;
}

// ============================================================================
// Optional artwork enrichment
// ============================================================================

export interface ArtworkEnrichmentSettings {
  anilist: boolean;
  tvmaze: boolean;
  posters: boolean;
  banners: boolean;
  rateLimit: number;
  creditsVisible: boolean;
}

/**
 * Off by default: artwork from external metadata is an explicit opt-in.
 * The worker also refuses to run without a server-side TMDB_API_KEY.
 */
export async function getArtworkEnrichmentSettings(executor: SettingsExecutor = db): Promise<ArtworkEnrichmentSettings> {
  const { ARTWORK_ENRICHMENT_POSTERS, ARTWORK_ENRICHMENT_BANNERS, ARTWORK_ENRICHMENT_RATE_LIMIT, ARTWORK_CREDITS_VISIBLE } = SETTINGS_KEYS;
  const values = await getSettingsFresh([
    SETTINGS_KEYS.ANILIST_POSTERS, SETTINGS_KEYS.TVMAZE_POSTERS,
    ARTWORK_ENRICHMENT_POSTERS, ARTWORK_ENRICHMENT_BANNERS, ARTWORK_ENRICHMENT_RATE_LIMIT, ARTWORK_CREDITS_VISIBLE,
  ], executor);
  return {
    anilist: values.get(SETTINGS_KEYS.ANILIST_POSTERS) === 'true',
    tvmaze: values.get(SETTINGS_KEYS.TVMAZE_POSTERS) === 'true',
    posters: values.get(ARTWORK_ENRICHMENT_POSTERS) === 'true',
    banners: values.get(ARTWORK_ENRICHMENT_BANNERS) === 'true',
    rateLimit: clampArtworkBatchLimit(Number(values.get(ARTWORK_ENRICHMENT_RATE_LIMIT) ?? null)),
    creditsVisible: creditsVisible(values.get(ARTWORK_CREDITS_VISIBLE)),
  };
}

function creditsVisible(value: string | null | undefined) {
  return value == null ? DEFAULT_ARTWORK_CREDITS_VISIBLE : value === 'true';
}

export async function artworkCreditsVisible() {
  return creditsVisible(await getSetting(SETTINGS_KEYS.ARTWORK_CREDITS_VISIBLE));
}

/**
 * Paid registration (prices, receiving keys); falls back to the defaults
 */
export async function getPaidRegistration(): Promise<PaidRegistrationConfig> {
  return parsePaidRegistration(await getSetting(SETTINGS_KEYS.PAID_REGISTRATION));
}

export async function setPaidRegistration(config: PaidRegistrationConfig): Promise<void> {
  await setSetting(SETTINGS_KEYS.PAID_REGISTRATION, JSON.stringify(config));
}
