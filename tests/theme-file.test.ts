import { describe, expect, it } from 'vitest';
import { appearanceSchema, DEFAULT_APPEARANCE, homeSections, type Appearance } from '../shared/utils/appearance';
import { applyThemeFile, themeFile } from '../shared/utils/themeFile';
import { applyTemplate, SITE_TEMPLATE_IDS } from '../app/utils/siteTemplates';
import { menuGroups } from '../shared/utils/siteLayout';

const link = (id: string, label: string) => ({ id: `link-${id}`, label, icon: 'ph:link' as const, url: `https://${label}.example` });
const site = (name: string, group: string): Appearance => appearanceSchema.parse({
  ...structuredClone(DEFAULT_APPEARANCE),
  login: { layout: 'split', image: `/uploads/appearance-${'a'.repeat(16)}.png` },
  images: { homeBanner: `/uploads/appearance-${'b'.repeat(16)}.png` },
  texts: { en: { 'shell.nav.home': `${name}-text` } },
  colors: { light: {}, dark: { bg: '#101010' } },
  home: {
    ...DEFAULT_APPEARANCE.home, title: `${name}-title`, description: `${name}-description`, header: 'solid', blur: 12,
    source: 'manual', picks: ['c'.repeat(40)], captions: [{ locale: 'en', title: `${name}-caption`, text: '' }],
    sections: [
      { id: 'latest', visible: true, options: { title: `${name}-latest`, categories: [`${name}-cat`], count: 12 } },
      { id: 'hero', visible: true },
    ],
  },
  layout: {
    nav: {
      position: 'top', collapsed: false, showVersion: false,
      groups: [{ id: group, label: `${name}-group`, items: [{ id: 'forum', label: `${name}-forum`, icon: 'ph:fire' }, link(name, `${name}-link`)] }],
    },
    bar: [link(`${name}b`, `${name}-bar`), { id: 'search' }, { id: 'stats', hidden: true }],
    account: [link(`${name}c`, `${name}-account`), { id: 'profile' }],
  },
});

describe('theme file', () => {
  it('holds the design and nothing of the site', () => {
    const text = themeFile(site('alpha', 'community'));
    expect(text).not.toMatch(/alpha|uploads|c{40}|example/);
    expect(JSON.parse(text).theme).toMatchObject({ colors: { dark: { bg: '#101010' } }, home: { header: 'solid', blur: 12 }, login: { layout: 'split' } });
    expect(JSON.parse(text).theme.home.sections[0]).toEqual({ id: 'latest', visible: true, options: { count: 12 } });
  });

  it('gives its look to another site, which keeps what it owns', () => {
    const own = site('beta', 'group-mine');
    own.home.blur = undefined;
    own.home.fan = true;
    const next = applyThemeFile(own, themeFile(site('alpha', 'community')))!;
    expect(appearanceSchema.safeParse(next).success).toBe(true);
    expect(JSON.stringify(next)).not.toContain('alpha');
    expect(next).toMatchObject({ images: own.images, texts: own.texts, login: own.login });
    expect(next.home).toMatchObject({ title: 'beta-title', picks: own.home.picks, captions: own.home.captions, blur: 12 });
    expect(next.home.fan).toBeUndefined();
    expect(homeSections(next.home)[0]!.options).toEqual({ count: 12, title: 'beta-latest', categories: ['beta-cat'] });
    const [first] = menuGroups(next.layout);
    expect(first).toMatchObject({ id: 'community', items: [{ id: 'forum', label: 'beta-forum', icon: 'ph:fire' }, { id: 'shoutbox' }, { id: 'rules' }, { label: 'beta-link' }] });
    expect(next.layout.bar.at(-1)).toMatchObject({ label: 'beta-bar' });
    expect(next.layout.account.at(-1)).toMatchObject({ label: 'beta-account' });
  });

  it('comes back the same for every template', () => {
    for (const id of SITE_TEMPLATE_IDS) {
      const text = themeFile(applyTemplate(DEFAULT_APPEARANCE, id));
      const next = applyThemeFile(DEFAULT_APPEARANCE, text)!;
      expect(themeFile(next), id).toBe(text);
      expect(applyThemeFile(next, text), id).toEqual(next);
    }
  });

  it('ignores links and texts written into a file by hand', () => {
    const file = JSON.parse(themeFile(DEFAULT_APPEARANCE));
    file.theme.layout.nav.groups[0].items.push(link('evil', 'evil'));
    file.theme.layout.bar.push(link('evil2', 'evil'));
    file.theme.home.sections[0].options = { title: 'evil' };
    file.theme.home.title = 'evil';
    file.theme.texts = { en: { 'shell.nav.home': 'evil' } };
    file.theme.images = { homeBanner: 'https://evil.example/x.png' };
    const next = applyThemeFile(DEFAULT_APPEARANCE, JSON.stringify(file));
    expect(next).toBeDefined();
    expect(JSON.stringify(next)).not.toContain('evil');
  });

  it('never makes more menu groups than a site can save', () => {
    const full = structuredClone(DEFAULT_APPEARANCE);
    full.layout.nav.groups = Array.from({ length: 10 }, (_, i) => ({ id: `group-${i}`, label: `Group ${i}`, items: [] }));
    const next = applyThemeFile(DEFAULT_APPEARANCE, themeFile(full))!;
    expect(appearanceSchema.safeParse(next).success).toBe(true);
    expect(next.layout.nav.groups).toHaveLength(10);
    expect(next.layout.nav.groups.at(-1)!.items.map((item) => item.id)).toContain('admin');
  });

  it('refuses anything else', () => {
    const file = JSON.parse(themeFile(DEFAULT_APPEARANCE));
    const broken = { ...file, theme: { ...file.theme, colors: { light: { bg: 'red;}body{display:none' }, dark: {} } } };
    for (const text of ['', 'null', '[]', '{}', 'not json', JSON.stringify({ ...file, version: 2 }), JSON.stringify(broken)]) {
      expect(applyThemeFile(DEFAULT_APPEARANCE, text), text.slice(0, 40)).toBeUndefined();
    }
  });
});
