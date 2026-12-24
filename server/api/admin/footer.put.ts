import { z } from 'zod';
import { requireAdminSession } from '../../utils/adminAuth';
import { describeFields, logAdminAction } from '../../utils/adminLog';
import { validateBody } from '../../utils/schemas';
import {
  SETTINGS_KEYS,
  deleteSetting,
  getFooterIconSize,
  getFooterLinks,
  getFooterTagline,
  setSetting,
} from '../../utils/settings';
import { parseFooterIconSize, parseFooterLinks } from '../../../shared/utils/footerLinks';

const footerSchema = z.object({
  links: z.array(z.unknown()).optional(),
  iconSize: z.unknown().optional(),
  // null resets to the default text, '' hides it
  tagline: z.string().max(100).nullable().optional(),
});

/**
 * PUT /api/admin/footer
 * Footer links (icon, label, url), icon size in pixels and tagline
 */
export default defineEventHandler(async (event) => {
  const session = await requireAdminSession(event);
  const body = await validateBody(event, footerSchema);

  // Validate everything before writing anything
  const links = body.links !== undefined ? parseFooterLinks(body.links) : undefined;
  if (links === null) {
    throw createError({
      statusCode: 400,
      message: 'Invalid footer links (unknown icon, or URL not http(s)/mailto)',
    });
  }

  const iconSize = body.iconSize !== undefined ? parseFooterIconSize(body.iconSize) : undefined;
  if (iconSize === null) {
    throw createError({
      statusCode: 400,
      message: 'Invalid footer icon size (whole number from 12 to 32 px)',
    });
  }

  if (links !== undefined) {
    await setSetting(SETTINGS_KEYS.FOOTER_LINKS, JSON.stringify(links));
  }

  if (iconSize !== undefined) {
    await setSetting(SETTINGS_KEYS.FOOTER_ICON_SIZE, String(iconSize));
  }

  if (body.tagline !== undefined) {
    if (body.tagline === null) {
      // Back to the default translated text
      await deleteSetting(SETTINGS_KEYS.FOOTER_TAGLINE);
    } else {
      await setSetting(SETTINGS_KEYS.FOOTER_TAGLINE, body.tagline.trim());
    }
  }

  const [savedLinks, savedIconSize, tagline] = await Promise.all([
    getFooterLinks(),
    getFooterIconSize(),
    getFooterTagline(),
  ]);

  await logAdminAction(event, session.user, {
    action: 'footer.update',
    targetType: 'settings',
    summary: describeFields(
      'Updated the footer',
      [
        body.links !== undefined && 'links',
        body.iconSize !== undefined && 'icon size',
        body.tagline !== undefined && 'tagline',
      ].filter((field): field is string => Boolean(field))
    ),
    // Labels only: the addresses are public, but URLs stay out of the trail
    metadata: { links: savedLinks.map((link) => link.label), iconSize: savedIconSize },
  });

  return { links: savedLinks, tagline, iconSize: savedIconSize };
});
