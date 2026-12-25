import type { H3Event } from 'h3';
import type { Appearance, HomeSettings } from '../../shared/utils/appearance';
import { keepTextOverrides } from '../../shared/utils/appearance';
import { cleanOptions } from '../../shared/utils/homeOptions';
import { changedKeys, describeFields, logAdminAction } from './adminLog';
import { getLocaleSource } from './localeSource';

/** Everything the visual editor stores outside the home page */
export type GeneralAppearance = Omit<Appearance, 'home'>;

/** Only keep overrides of texts that exist */
export async function knownTexts(sent: Appearance['texts']): Promise<Appearance['texts']> {
  const texts: Appearance['texts'] = {};
  for (const [locale, overrides] of Object.entries(sent) as [keyof Appearance['texts'], Record<string, string>][]) {
    const kept = keepTextOverrides(overrides, await getLocaleSource(locale));
    if (Object.keys(kept).length > 0) texts[locale] = kept;
  }
  return texts;
}

/** The home page and the images have their own endpoints: keep the stored ones */
export function mergeGeneral(stored: Appearance, sent: GeneralAppearance, texts: Appearance['texts']): Appearance {
  return {
    ...sent,
    home: stored.home,
    login: { layout: sent.login.layout, image: stored.login.image },
    images: stored.images,
    texts,
  };
}

export async function logGeneralUpdate(
  event: H3Event,
  user: Parameters<typeof logAdminAction>[1],
  current: Appearance,
  next: Appearance
): Promise<void> {
  await logAdminAction(event, user, {
    action: 'appearance.update',
    targetType: 'settings',
    summary: describeFields('Updated appearance', changedKeys(
      { ...current, home: null }, { ...next, home: null }
    )),
    metadata: {
      preset: next.preset,
      // Overridden texts per locale: how many, not what they say
      textOverrides: Object.fromEntries(
        Object.entries(next.texts).map(([locale, overrides]) => [locale, Object.keys(overrides ?? {}).length])
      ),
    },
  });
}

/** The live image, or the default backdrop when there is none */
function withLiveImage(home: HomeSettings, live: HomeSettings): HomeSettings {
  if (live.questImage) return { ...home, questImage: live.questImage, questFocus: live.questFocus };
  return {
    ...home,
    questImage: undefined,
    questFocus: undefined,
    sections: home.sections?.map(row => row.id === 'quests' && row.options?.questBackdrop === 'custom'
      ? { ...row, options: cleanOptions('quests', { ...row.options, questBackdrop: 'beacon' }) }
      : row),
  };
}

/**
 * Settle which quest image a saved home page refers to, or null when it was
 * prepared against an image another admin has replaced since. Publishing deletes
 * the previous file, so an upload or a removal must name the one it replaces.
 */
export function settleQuestImage(
  home: HomeSettings,
  live: HomeSettings,
  { publish, uploading = false, replaces }: { publish: boolean; uploading?: boolean; replaces?: string | null }
): HomeSettings | null {
  const current = live.questImage ?? null;
  const sent = home.questImage ?? null;
  if (uploading) return sent === current ? home : null;
  // Omitted: this client does not edit the image
  if (home.questImage === undefined) return withLiveImage(home, live);
  if (sent) {
    if (sent === current) return home;
    return publish ? null : withLiveImage(home, live); // A draft deletes nothing: no reason to refuse it
  }
  // Older clients do not say which image they remove
  return publish && current && replaces !== undefined && replaces !== current ? null : home;
}
