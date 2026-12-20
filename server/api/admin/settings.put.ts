import { randomUUID } from 'node:crypto';
import { requireAdminSession } from '../../utils/adminAuth';
import { describeFields, logAdminAction } from '../../utils/adminLog';
import {
  setRegistrationOpen,
  setSetting, setSettings, getSettingFresh,
  SETTINGS_KEYS,
} from '../../utils/settings';
import { validateBody, adminSettingsSchema } from '../../utils/schemas';

/**
 * PUT /api/admin/settings
 * Update tracker settings (admin only)
 */
export default defineEventHandler(async (event) => {
  const session = await requireAdminSession(event);

  // Validate request body with Zod
  const body = await validateBody(event, adminSettingsSchema);

  if (typeof body.registrationOpen === 'boolean') {
    await setRegistrationOpen(body.registrationOpen);
  }

  if (typeof body.inviteEnabled === 'boolean') {
    await setSetting(
      SETTINGS_KEYS.INVITE_ENABLED,
      body.inviteEnabled ? 'true' : 'false'
    );
  }

  if (typeof body.defaultInvites === 'number') {
    await setSetting(
      SETTINGS_KEYS.DEFAULT_INVITES,
      body.defaultInvites.toString()
    );
  }

  if (typeof body.minRatio === 'number') {
    await setSetting(SETTINGS_KEYS.MIN_RATIO, body.minRatio.toString());
  }

  if (typeof body.starterUpload === 'number') {
    await setSetting(
      SETTINGS_KEYS.STARTER_UPLOAD,
      body.starterUpload.toString()
    );
  }

  if (typeof body.siteName === 'string') {
    await setSetting(SETTINGS_KEYS.SITE_NAME, body.siteName);
  }

  if (typeof body.siteLogo === 'string') {
    await setSetting(SETTINGS_KEYS.SITE_LOGO, body.siteLogo);
  }

  if (body.siteLogoImage !== undefined) {
    if (body.siteLogoImage === null || body.siteLogoImage === '') {
      await setSetting(SETTINGS_KEYS.SITE_LOGO_IMAGE, '');
    } else {
      await setSetting(SETTINGS_KEYS.SITE_LOGO_IMAGE, body.siteLogoImage);
    }
  }

  if (body.siteSubtitle !== undefined) {
    if (body.siteSubtitle === null || body.siteSubtitle === '') {
      await setSetting(SETTINGS_KEYS.SITE_SUBTITLE, '');
    } else {
      await setSetting(SETTINGS_KEYS.SITE_SUBTITLE, body.siteSubtitle);
    }
  }

  if (body.siteNameColor !== undefined) {
    if (body.siteNameColor === null || body.siteNameColor === '') {
      await setSetting(SETTINGS_KEYS.SITE_NAME_COLOR, '');
    } else {
      await setSetting(SETTINGS_KEYS.SITE_NAME_COLOR, body.siteNameColor);
    }
  }

  if (typeof body.siteNameBold === 'boolean') {
    await setSetting(
      SETTINGS_KEYS.SITE_NAME_BOLD,
      body.siteNameBold ? 'true' : 'false'
    );
  }

  // Extended branding
  if (body.authTitle !== undefined) {
    await setSetting(SETTINGS_KEYS.AUTH_TITLE, body.authTitle || '');
  }

  if (body.authSubtitle !== undefined) {
    await setSetting(SETTINGS_KEYS.AUTH_SUBTITLE, body.authSubtitle || '');
  }

  if (body.footerText !== undefined) {
    await setSetting(SETTINGS_KEYS.FOOTER_TEXT, body.footerText || '');
  }

  if (body.pageTitleSuffix !== undefined) {
    await setSetting(
      SETTINGS_KEYS.PAGE_TITLE_SUFFIX,
      body.pageTitleSuffix || ''
    );
  }

  if (body.welcomeMessage !== undefined) {
    await setSetting(SETTINGS_KEYS.WELCOME_MESSAGE, body.welcomeMessage || '');
  }

  if (body.siteRules !== undefined) {
    await setSetting(SETTINGS_KEYS.SITE_RULES, body.siteRules || '');
  }

  // Saving unrelated settings must not bring a dismissed banner back.
  const announcement = {
    [SETTINGS_KEYS.ANNOUNCEMENT_ENABLED]: body.announcementEnabled?.toString(),
    [SETTINGS_KEYS.ANNOUNCEMENT_MESSAGE]: body.announcementMessage,
    [SETTINGS_KEYS.ANNOUNCEMENT_TYPE]: body.announcementType,
  };
  const changes: Record<string, string> = {};
  for (const [key, value] of Object.entries(announcement)) {
    if (value !== undefined && value !== await getSettingFresh(key)) changes[key] = value;
  }
  if (Object.keys(changes).length) {
    await setSettings({ ...changes, [SETTINGS_KEYS.ANNOUNCEMENT_VERSION]: randomUUID() });
  }

  // Homepage content
  if (typeof body.heroTitle === 'string') {
    await setSetting(SETTINGS_KEYS.HERO_TITLE, body.heroTitle);
  }

  if (typeof body.heroSubtitle === 'string') {
    await setSetting(SETTINGS_KEYS.HERO_SUBTITLE, body.heroSubtitle);
  }

  if (typeof body.statusBadgeText === 'string') {
    await setSetting(SETTINGS_KEYS.STATUS_BADGE_TEXT, body.statusBadgeText);
  }

  if (typeof body.feature1Title === 'string') {
    await setSetting(SETTINGS_KEYS.FEATURE_1_TITLE, body.feature1Title);
  }

  if (typeof body.feature1Desc === 'string') {
    await setSetting(SETTINGS_KEYS.FEATURE_1_DESC, body.feature1Desc);
  }

  if (typeof body.feature2Title === 'string') {
    await setSetting(SETTINGS_KEYS.FEATURE_2_TITLE, body.feature2Title);
  }

  if (typeof body.feature2Desc === 'string') {
    await setSetting(SETTINGS_KEYS.FEATURE_2_DESC, body.feature2Desc);
  }

  if (typeof body.feature3Title === 'string') {
    await setSetting(SETTINGS_KEYS.FEATURE_3_TITLE, body.feature3Title);
  }

  if (typeof body.feature3Desc === 'string') {
    await setSetting(SETTINGS_KEYS.FEATURE_3_DESC, body.feature3Desc);
  }

  // Field names only: texts are long, and the switches below are worth their value
  const values = body as Record<string, unknown>;
  const fields = Object.keys(values).filter((key) => values[key] !== undefined).sort();
  const switches = ['registrationOpen', 'inviteEnabled', 'defaultInvites', 'minRatio', 'starterUpload', 'announcementEnabled'];
  // The branding page saves through this endpoint too
  const branding = fields.length > 0 && fields.every((key) => /^(site|auth|footer|pageTitle|welcome|hero|feature|statusBadge)/.test(key));
  await logAdminAction(event, session.user, {
    action: branding ? 'settings.branding.update' : 'settings.update',
    targetType: 'settings',
    summary: describeFields(branding ? 'Updated branding' : 'Updated settings', fields),
    metadata: Object.fromEntries(switches.filter((key) => values[key] !== undefined).map((key) => [key, values[key]])),
  });

  return {
    success: true,
    ...body,
  };
});
