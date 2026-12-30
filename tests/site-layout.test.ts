import { describe, expect, it } from 'vitest';
import { DEFAULT_APPEARANCE, buildThemeCss, homeSchema, homeSections, parseAppearance } from '../shared/utils/appearance';
import {
  ACCOUNT_ITEMS, BAR_ITEMS, DEFAULT_LAYOUT, NAV_ITEM_IDS, accountEntries, barEntries, isMenuUrl, menuGroups,
  moveNextTo, placeNavEntry, siteLayoutSchema, splitBar, type SiteLayout,
} from '../shared/utils/siteLayout';

const link = { id: 'link-abc', label: 'Rules', icon: 'ph:scales' as const, url: '/forum/rules' };
const withNav = (groups: SiteLayout['nav']['groups']): SiteLayout => ({ ...DEFAULT_LAYOUT, nav: { ...DEFAULT_LAYOUT.nav, groups } });
const ids = (layout: SiteLayout) => menuGroups(layout).map((group) => [group.id, group.items.map((item) => item.id)]);

describe('site layout', () => {
  it('keeps the shipped menu when nothing was arranged', () => {
    expect(parseAppearance({ preset: 'forest' }).layout).toEqual(DEFAULT_LAYOUT);
    expect(ids(DEFAULT_LAYOUT)).toEqual([
      ['browse', ['home', 'torrents', 'upload', 'bounties']],
      ['community', ['forum', 'shoutbox', 'rules']],
      ['account', ['messages', 'watchlist', 'trophies', 'shop', 'invites', 'profile']],
      ['staff', ['mod', 'admin']],
    ]);
    expect(barEntries(DEFAULT_LAYOUT).map((entry) => entry.id)).toEqual([...BAR_ITEMS]);
    expect(accountEntries(DEFAULT_LAYOUT).map((entry) => entry.id)).toEqual([...ACCOUNT_ITEMS]);
  });

  it('keeps the balance opt-in and accepts a short literal name independently of its position', () => {
    expect(barEntries(DEFAULT_LAYOUT).find(row => row.id === 'points')?.hidden).toBe(true);
    const saved = siteLayoutSchema.parse({ ...DEFAULT_LAYOUT, bar: [{ id: 'points' }], pointName: '  Perles  ' });
    expect(saved.pointName).toBe('Perles');
    expect(splitBar(barEntries(saved)).main[0]?.id).toBe('points');
    expect(siteLayoutSchema.safeParse({ ...saved, pointName: 'a'.repeat(25) }).success).toBe(false);
  });

  it('keeps the saved order and adds the entries it does not mention', () => {
    const layout = withNav([{ id: 'group-x', label: 'Mine', items: [{ id: 'forum' }, link, { id: 'home', hidden: true }] }]);
    expect(siteLayoutSchema.parse(layout)).toEqual(layout);
    const groups = menuGroups(layout);
    expect(groups[0]!.items.map((item) => item.id)).toEqual(['forum', 'link-abc', 'home']);
    const all = groups.flatMap((group) => group.items.map((item) => item.id));
    expect(new Set(all).size).toBe(all.length);
    expect(all).toEqual(expect.arrayContaining([...NAV_ITEM_IDS]));
  });

  it('never hides the way back to the admin area, nor changes the saved setting', () => {
    const layout = withNav([{ id: 'staff', items: [{ id: 'admin', hidden: true }] }]);
    expect(menuGroups(layout)[0]!.items[0]).toEqual({ id: 'admin', hidden: undefined });
    expect(layout.nav.groups).toEqual([{ id: 'staff', items: [{ id: 'admin', hidden: true }] }]);
  });

  it('only accepts pages of this site and http(s) addresses', () => {
    for (const url of ['/forum', '/torrents?search=a', 'https://example.org/x', 'http://example.org']) expect(isMenuUrl(url), url).toBe(true);
    for (const url of ['', 'forum', 'https://', 'javascript:alert(1)', 'data:text/html,x', '//evil.example', '/\\evil.example', '/\t/evil.example', 'mailto:a@b.c']) {
      expect(isMenuUrl(url), url).toBe(false);
    }
  });

  it('rejects duplicates, unknown entries and icons, and too many links', () => {
    const invalid: unknown[] = [
      withNav([{ id: 'browse', items: [{ id: 'home' }] }, { id: 'staff', items: [{ id: 'home' }] }]),
      withNav([{ id: 'browse', items: [] }, { id: 'browse', items: [] }]),
      { ...DEFAULT_LAYOUT, bar: [{ id: 'unknown' }] },
      { ...DEFAULT_LAYOUT, bar: [{ ...link, icon: 'ph:unlisted' }] },
      { ...DEFAULT_LAYOUT, bar: [{ ...link, url: 'javascript:alert(1)' }] },
      { ...DEFAULT_LAYOUT, account: Array.from({ length: 6 }, (_, i) => ({ ...link, id: 'link-' + i })) },
      { ...DEFAULT_LAYOUT, nav: { ...DEFAULT_LAYOUT.nav, position: 'bottom' } },
    ];
    for (const layout of invalid) expect(siteLayoutSchema.safeParse(layout).success, JSON.stringify(layout)).toBe(false);
  });

  it('falls back to the shipped layout alone when the stored one is invalid', () => {
    const parsed = parseAppearance({ preset: 'forest', layout: { nav: 'broken' } });
    expect(parsed.layout).toEqual(DEFAULT_LAYOUT);
    expect(parsed.preset).toBe('forest');
  });

  it('pushes what follows the search and activity next to the account menu', () => {
    const names = (layout: SiteLayout) => Object.values(splitBar(barEntries(layout))).map((part) => part.map((entry) => entry.id));
    expect(names(DEFAULT_LAYOUT)).toEqual([['search', 'stats'], ['freeleech', 'transfer']]);
    expect(names({ ...DEFAULT_LAYOUT, bar: [link, { id: 'search' }, { id: 'stats', hidden: true }] })).toEqual([['link-abc', 'search'], ['freeleech', 'transfer']]);
    expect(names({ ...DEFAULT_LAYOUT, bar: [{ id: 'search', hidden: true }, { id: 'stats', hidden: true }] })).toEqual([[], ['freeleech', 'transfer']]);
  });
});

describe('home shoutbox block', () => {
  it('is opt-in, for new installs and for homes saved before it existed', () => {
    const shown = (home: typeof DEFAULT_APPEARANCE.home) => homeSections(home).filter((row) => row.visible).map((row) => row.id);
    expect(shown(DEFAULT_APPEARANCE.home)).not.toContain('shoutbox');
    const saved = homeSchema.parse({ ...DEFAULT_APPEARANCE.home, sections: [{ id: 'forum', visible: true, half: true }] });
    expect(shown(saved)).toEqual(['forum']);
    expect(saved.sections![0]!.half).toBe(true);
  });
});

describe('theme over the home design', () => {
  it('only overrides what the admin changed', () => {
    expect(buildThemeCss(DEFAULT_APPEARANCE)).not.toContain('[data-design]');
    const css = buildThemeCss({ ...DEFAULT_APPEARANCE, radius: 'none' });
    expect(css).toContain('html:root [data-design]{--room-radius:0rem;--control-radius:0rem;--site-corner:0rem;}');
    const full = buildThemeCss({ ...DEFAULT_APPEARANCE, preset: 'midnight', fonts: { ...DEFAULT_APPEARANCE.fonts, heading: 'serif' } });
    expect(full).toMatch(/\[data-design\]\{--display:"Source Serif 4"[^}]*--tint:#6ea8ff;--site-accent:#6ea8ff;\}$/);
  });
});

describe('visual editor moves', () => {
  const ids = (rows: { id: string }[]) => rows.map((row) => row.id).join();
  const rows = ['a', 'b', 'c', 'd'].map((id) => ({ id }));

  it('drops a row before or after another, in both directions', () => {
    expect(ids(moveNextTo(rows, 'a', 'c', true))).toBe('b,c,a,d');
    expect(ids(moveNextTo(rows, 'a', 'c', false))).toBe('b,a,c,d');
    expect(ids(moveNextTo(rows, 'd', 'a', false))).toBe('d,a,b,c');
  });
  it('changes nothing for an unknown row or target, or itself', () => {
    expect(moveNextTo(rows, 'x', 'a', true)).toBe(rows);
    expect(moveNextTo(rows, 'a', 'x', true)).toBe(rows);
    expect(moveNextTo(rows, 'a', 'a', true)).toBe(rows);
  });
  it('moves a menu entry to another group without losing or copying it', () => {
    const groups = menuGroups(DEFAULT_LAYOUT);
    const count = groups.flatMap((group) => group.items).length;
    const next = placeNavEntry(groups, groups[0]!.items[1]!.id, groups[1]!.id, 0);
    expect(next[1]!.items[0]).toEqual(groups[0]!.items[1]);
    expect(next.flatMap((group) => group.items)).toHaveLength(count);
    expect(placeNavEntry(groups, groups[0]!.items[0]!.id, 'group-gone')).toBe(groups);
  });
});
