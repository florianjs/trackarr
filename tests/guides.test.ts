import { describe, expect, it } from 'vitest';
import { cleanGuides } from '../server/utils/guideText';
import { guidesSchema, localArticle, type Guides } from '../shared/utils/guides';
import { nextPluginState, pluginConfig, previewPluginBlocks } from '../shared/utils/sitePlugins';
import { homeSections, DEFAULT_APPEARANCE } from '../shared/utils/appearance';

const config: Guides = {
  id: 'guides',
  home: { fallback: 'fr', translations: { fr: { title: 'Règles', body: '<p>Bonjour</p>' }, ar: { body: 'مرحبا' } } },
  rescue: { fallback: 'en', translations: { en: { body: 'Check the files.' } } },
};

describe('news and guides', () => {
  it('keeps distinct slots, explicit fallback languages and RTL text', () => {
    const saved = guidesSchema.parse(config);
    expect(localArticle(saved.home!, 'de')).toEqual({ lang: 'fr', title: 'Règles', body: '<p>Bonjour</p>' });
    expect(localArticle(saved.home!, 'ar')).toEqual({ lang: 'ar', body: 'مرحبا' });
    expect(localArticle(saved.rescue!, 'fr').lang).toBe('en');
    expect(homeSections(DEFAULT_APPEARANCE.home).find(row => row.id === 'guides')?.visible).toBe(false);
  });

  it('rejects unknown languages, missing fallback, empty and oversized articles', () => {
    for (const home of [undefined, { ...config.home, fallback: 'it' },
      { fallback: 'de', translations: { xx: { body: 'x' } } },
      { fallback: 'fr', translations: { fr: { body: 'x'.repeat(12001) } } }]) {
      expect(pluginConfig.safeParse({ id: 'guides', home }).success).toBe(false);
    }
    expect(cleanGuides({ id: 'guides', home: { fallback: 'en', translations: { en: { body: '<script>bad()</script>' } } } })).toBeUndefined();
  });

  it('sanitizes every locale on save and on read without mutating drafts', () => {
    const body = '<p style="position:fixed" onclick="bad()">Hello</p><a href="javascript:bad()">X</a><a href="/rules">Rules</a>';
    const draft: Guides = { ...config, rescue: { fallback: 'en', translations: { en: { body }, fr: { body } } } };
    const saved = cleanGuides(draft)!;
    for (const text of Object.values(saved.rescue!.translations)) {
      expect(text?.body).not.toMatch(/position|onclick|javascript/);
      expect(text?.body).toContain('href="/rules"');
      expect(text?.body).toContain('rel="noopener noreferrer"');
    }
    expect(cleanGuides(saved)).toEqual(saved);
    expect(draft.rescue!.translations.en?.body).toBe(body);
  });

  it('keeps member guide content out of the visitor preview and checks revisions', () => {
    const saved = nextPluginState(undefined, { action: 'configure', config, revision: 0 })!;
    expect(saved.enabled).toBe(false);
    const enabled = nextPluginState(saved, { action: 'toggle', id: 'guides', enabled: true, revision: 1 })!;
    expect(nextPluginState(enabled, { action: 'configure', config, revision: 1 })).toBeNull();
    expect(previewPluginBlocks([enabled], 'visitor', 0).blocks).toEqual({});
    expect(previewPluginBlocks([enabled], 'member', 0).blocks.guides?.config).toEqual({ id: 'guides', home: config.home });
    expect(previewPluginBlocks([saved], 'member', 0).blocks).toEqual({});
  });
});
