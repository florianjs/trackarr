import { requireAdminSession } from '../../../utils/adminAuth';
import { changedKeys, describeFields, logAdminAction } from '../../../utils/adminLog';
import { getAppearance, setAppearance } from '../../../utils/settings';
import { getLocaleSource } from '../../../utils/localeSource';
import { validateBody } from '../../../utils/schemas';
import { appearanceSchema, keepTextOverrides } from '../../../../shared/utils/appearance';

/**
 * PUT /api/admin/appearance
 * Save theme, fonts, login layout and text overrides (admin only). Images are
 * set by POST /api/admin/appearance/image, so the stored ones are kept.
 */
export default defineEventHandler(async (event) => {
  const session = await requireAdminSession(event);
  const body = await validateBody(event, appearanceSchema);

  const texts: typeof body.texts = {};
  for (const [locale, overrides] of Object.entries(body.texts) as [keyof typeof body.texts, Record<string, string>][]) {
    const kept = keepTextOverrides(overrides, await getLocaleSource(locale));
    if (Object.keys(kept).length > 0) texts[locale] = kept;
  }

  const current = await getAppearance();
  const appearance = {
    ...body,
    home: current.home, // Only an explicit publication replaces the live design.
    login: { layout: body.login.layout, image: current.login.image },
    images: current.images,
    texts,
  };
  await setAppearance(appearance);

  await logAdminAction(event, session.user, {
    action: 'appearance.update',
    targetType: 'settings',
    summary: describeFields('Updated appearance', changedKeys(current, appearance)),
    metadata: {
      preset: appearance.preset,
      // Overridden texts per locale: how many, not what they say
      textOverrides: Object.fromEntries(
        Object.entries(texts).map(([locale, overrides]) => [locale, Object.keys(overrides ?? {}).length])
      ),
    },
  });

  return appearance;
});
