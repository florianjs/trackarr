import { describe, expect, it } from 'vitest';
import { applyTemplate, SITE_TEMPLATE_IDS } from '../app/utils/siteTemplates';
import { appearanceSchema, DEFAULT_APPEARANCE, homeSchema, homeSections, type Appearance } from '../shared/utils/appearance';
import { barEntries, siteLayoutSchema } from '../shared/utils/siteLayout';

const link = { id: 'link-abc', label: 'Wiki', url: 'https://example.com', icon: 'ph:house' };
const custom = (): Appearance => ({
  ...structuredClone(DEFAULT_APPEARANCE),
  colors: { light: { free: '#112233' }, dark: {} },
  texts: { en: { 'nav.home': 'Start' } },
  home: {
    ...DEFAULT_APPEARANCE.home, source: 'manual', picks: [],
    sections: [
      { id: 'comments', visible: true, options: { count: 12 } },
      { id: 'shelf', visible: true },
    ],
  },
  layout: {
    nav: { position: 'end', collapsed: true, showVersion: false, groups: [{ id: 'browse', items: [{ id: 'home', label: 'Start' }] }] },
    bar: [{ id: 'search' }, link] as Appearance['layout']['bar'],
    account: [],
  },
});
const visible = (appearance: Appearance) => homeSections(appearance.home).filter((row) => row.visible).map((row) => row.id);

describe('one-click templates', () => {
  it.each(SITE_TEMPLATE_IDS)('%s: can be published, and applying it twice changes nothing', (id) => {
    const once = applyTemplate(custom(), id);
    expect(siteLayoutSchema.safeParse(once.layout).success).toBe(true);
    expect(homeSchema.safeParse(once.home).success).toBe(true);
    expect(appearanceSchema.safeParse(once).success).toBe(true);
    expect(applyTemplate(once, id)).toEqual(once);
  });

  it.each(SITE_TEMPLATE_IDS)('%s: keeps what the admin typed or picked', (id) => {
    const before = custom();
    const after = applyTemplate(before, id);
    expect(after.texts).toEqual(before.texts);
    expect(after.home.source).toBe('manual');
    expect(after.layout.nav.groups).toEqual(before.layout.nav.groups);
    expect(after.layout.bar).toContainEqual(link);
    expect(homeSections(after.home).find((row) => row.id === 'comments')?.options).toEqual({ count: 12 });
    expect(before).toEqual(custom());
  });

  it('gives back the shipped look, whatever was tried before', () => {
    const back = applyTemplate(applyTemplate(DEFAULT_APPEARANCE, 'minimal'), 'shipped');
    expect(visible(back)).toEqual(visible(DEFAULT_APPEARANCE));
    expect(back.layout.nav).toEqual(DEFAULT_APPEARANCE.layout.nav);
    expect(barEntries(back.layout)).toEqual(barEntries(DEFAULT_APPEARANCE.layout));
    expect(back.preset).toBe('default');
  });

  it('shows only the blocks of the template, in its order', () => {
    expect(visible(applyTemplate(custom(), 'community'))).toEqual(['hero', 'shoutbox', 'forum', 'account', 'shelf', 'latest']);
    expect(visible(applyTemplate(custom(), 'minimal'))).toEqual(['hero', 'shelf']);
  });
});
