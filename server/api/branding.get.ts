import { isDemoMode } from '../utils/demo';
import { playerSettings } from '../media/policy';
import demo from '../media/demo.json';
import { db, schema } from '../db';
import { eq } from 'drizzle-orm';
import {
  getSetting,
  SETTINGS_KEYS,
  getSiteName,
  getSiteLogo,
  getSiteLogoImage,
  getSiteFavicon,
  getSiteSubtitle,
  getSiteNameColor,
  isSiteNameBold,
  getAuthTitle,
  getAuthSubtitle,
  getFooterText,
  getPageTitleSuffix,
  getFooterLinks,
  getFooterIconSize,
  getFooterTagline,
  artworkCreditsVisible,
  getWarrantCanary,
  getSiteRules,
} from '../utils/settings';
import { getBrandingPluginSettings } from '../utils/integratedPlugins';
import { canaryExpiresAt } from '../../shared/utils/canary';
import { sanitizeRichText } from '../utils/sanitize';
import { hasRichText } from '../../shared/utils/richText';

async function demoFilm() {
  if (!isDemoMode() || !(await playerSettings(false)).enabled) return;
  const [film] = await db.select({ active: schema.torrents.isActive, approved: schema.torrents.isApproved })
    .from(schema.torrents).where(eq(schema.torrents.infoHash, demo.hash));
  if (film?.active && film.approved) return demo.hash;
}

/**
 * GET /api/branding
 * Public endpoint for site branding (no auth required)
 */
export default defineEventHandler(async () => {
  const siteName = await getSiteName();
  const siteLogo = await getSiteLogo();
  const siteLogoImage = await getSiteLogoImage();
  const siteFavicon = await getSiteFavicon();
  const siteSubtitle = await getSiteSubtitle();
  const siteNameColor = await getSiteNameColor();
  const siteNameBold = await isSiteNameBold();
  const authTitle = await getAuthTitle();
  const authSubtitle = await getAuthSubtitle();
  const footerText = await getFooterText();
  const pageTitleSuffix = await getPageTitleSuffix();
  const [footerLinks, footerIconSize, footerTagline, plugins, canary, artwork, tvmazeCredit, rules] = await Promise.all([
    getFooterLinks(),
    getFooterIconSize(),
    getFooterTagline(),
    getBrandingPluginSettings(),
    getWarrantCanary(),
    artworkCreditsVisible(),
    getSetting(SETTINGS_KEYS.TVMAZE_CREDIT),
    getSiteRules(),
  ]);

  // Rich text fields are rendered with v-html: sanitize on the way out so
  // values stored before sanitization was added are covered too.
  return {
    demoMode: isDemoMode(),
    demoFilm: await demoFilm(),
    trophiesEnabled: plugins.trophiesEnabled,
    questsEnabled: plugins.mode !== 'off' && plugins.trophiesEnabled,
    siteName: sanitizeRichText(siteName),
    siteLogo,
    siteLogoImage,
    siteFavicon,
    siteSubtitle: sanitizeRichText(siteSubtitle),
    siteNameColor,
    siteNameBold,
    authTitle: sanitizeRichText(authTitle),
    authSubtitle: sanitizeRichText(authSubtitle),
    footerText: sanitizeRichText(footerText),
    pageTitleSuffix, // Rendered as text in <title>, never as HTML
    footerLinks, // Validated: known icons, http(s)/mailto URLs only
    footerIconSize, // Pixels: whole number from 12 to 32
    footerTagline, // Plain text; null = default, '' = hidden
    artworkCreditsVisible: artwork,
    tvmazeCredit: tvmazeCredit === 'true',
    watchlistEnabled: plugins.watchlistEnabled,
    shoutboxEnabled: plugins.shoutboxEnabled, // Hides the shoutbox link and widget when off
    rulesEnabled: hasRichText(sanitizeRichText(rules)), // Hides the rules link and upload section when empty
    // Yellow canary of the footer: shown while this date is in the future
    canaryValidUntil: canary ? canaryExpiresAt(canary).toISOString() : null,
  };
});
