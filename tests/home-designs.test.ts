import { reactive } from 'vue';
import { copyAppearance } from '../app/composables/useAppearance';
import { homeExcerpt, releaseExcerpt } from '../shared/utils/homeExcerpt';
import { describe, expect, it } from 'vitest';
import { DEFAULT_APPEARANCE, HOME_DESIGNS, homeSchema, parseAppearance, resolveHeader } from '../shared/utils/appearance';
import { homeSlides, posterFilms, withHomeOverride } from '../app/utils/home';

const home = DEFAULT_APPEARANCE.home;
const poster = 'poster-0123456789abcdef.webp';
const release = { infoHash: 'abc', name: 'Nord.2025.1080p.WEB', size: 1024, category: 'Film', poster };

describe('home design', () => {
  it('keeps the previous navigation on existing installations and respects header overrides', () => {
    expect(resolveHeader(parseAppearance({ preset: 'forest' }).home)).toBe('classic');
    for (const design of HOME_DESIGNS) {
      expect(resolveHeader({ ...home, design, header: 'solid' })).toBe('solid');
      expect(homeSchema.safeParse({ ...home, design }).success).toBe(true);
    }
    expect(resolveHeader({ ...home, design: 'crystal' })).toBe('floating');
    expect(resolveHeader({ ...home, design: 'cinema' })).toBe('glass');
  });

  it('keeps Classic and isolates browser choices from saved content', () => {
    expect(home.design).toBe('classic');
    const saved = { ...home, design: 'editorial' as const, title: 'From admin' };
    const local = { design: 'classic' as const, title: 'From cookie' };
    expect(withHomeOverride(saved, local)).toEqual({ ...saved, design: 'classic' });
    expect(withHomeOverride(saved, { header: 'glass' })).toEqual({ ...saved, header: 'glass' });
    expect(withHomeOverride(saved, JSON.parse('{"design":"unknown","header":"oops"}'))).toEqual(saved);
    expect(withHomeOverride(saved, null)).toBe(saved);
    expect(saved.design).toBe('editorial');
  });

  it('rejects invalid design options and limits public text', () => {
    for (const patch of [{ title: 'x'.repeat(81) }, { description: 'x'.repeat(281) }, { design: 'foo' }, { header: 'bar' }]) {
      expect(homeSchema.safeParse({ ...home, ...patch }).success).toBe(false);
    }
  });

  it('only uses locally stored poster files and keeps the detail link', () => {
    const list = posterFilms([release, ...[null, 'https://remote/image.jpg', '../file.png'].map(poster => ({ ...release, poster }))]);
    expect(list).toEqual([{
      name: 'Nord', image: '/uploads/' + poster, href: '/torrents/abc', details: ['2025', 'Film', '1.0 KB'], quality: '1080p',
    }]);
  });

  it('uses local banners with or without a cover and ignores remote artwork', () => {
    const banner = 'banner-0123456789abcdef.webp';
    const infoHash = 'a'.repeat(40);
    const list = posterFilms([{ ...release, banner, infoHash }, { ...release, poster: null, banner }]);
    expect(list[0]?.backdrop).toBe('/uploads/' + banner);
    expect(list[1]?.image).toBe('/uploads/' + banner);
    expect(posterFilms([{ ...release, banner: 'https://other.invalid/image.webp' }])[0]?.backdrop).toBeUndefined();
    const settings = { ...home, source: 'manual' as const, bannerHash: infoHash, blur: 55, fan: false };
    expect(homeSlides(settings, list, null, 'Welcome')[0]?.image).toBe('/uploads/' + banner);
    expect(homeSchema.parse(settings)).toEqual(settings);
    expect(homeSchema.safeParse({ ...settings, blur: 65 }).success).toBe(false);
    expect(homeSchema.safeParse({ ...settings, bannerHash: '../foreign' }).success).toBe(false);
  });

  it('uses the five latest films, falls back without inventing releases, and honours a manual banner', () => {
    const films = posterFilms(Array(8).fill(release));
    expect(homeSlides(home, films, null, 'Welcome')).toHaveLength(5);
    expect(homeSlides(home, [], null, 'Welcome')[0]).toMatchObject({ name: 'Welcome', backdrop: '/images/designs/horizon.webp' });
    const manual = homeSlides({ ...home, source: 'manual', title: 'News', description: 'Hello' }, films, '/uploads/banner.webp', 'Welcome');
    expect(manual).toHaveLength(1);
    expect(manual[0]).toMatchObject({ name: 'News', description: 'Hello', backdrop: '/uploads/banner.webp' });
    expect(manual[0]?.href).toBeUndefined();
  });
});

describe('home synopsis', () => {
  it('keeps short descriptions intact and truncates long ones on a word boundary', () => {
    expect(homeExcerpt('Hello')).toBe('Hello');
    expect(homeExcerpt('a'.repeat(180))).toHaveLength(180);
    const long = homeExcerpt('Orbit '.repeat(60));
    expect(long.endsWith('Orbit...')).toBe(true);
    expect(long.length).toBeLessThanOrEqual(180);
    expect(Array.from(homeExcerpt('🌙'.repeat(190)))).toHaveLength(180);
  });

  it('extracts the opening paragraph without links, media or spoilers', () => {
    expect(releaseExcerpt('[img]https://test.jpg[/img] [b]Orbital[/b] [spoiler]twist[/spoiler]')).toBe('Orbital');
    expect(releaseExcerpt('![cover](https://test.jpg) **Space** [station](https://test)\n\nOther')).toBe('Space station');
    expect(releaseExcerpt(null)).toBe('');
  });
});

describe('appearance preview', () => {
  it('detaches nested reactive settings when switching the login layout', () => {
    const saved = reactive(copyAppearance(DEFAULT_APPEARANCE));
    const draft = { ...saved, login: { ...saved.login, layout: 'split' as const } };
    const preview = copyAppearance(draft);
    expect(preview.login.layout).toBe('split');
    preview.home.title = 'New';
    expect(saved.home.title).toBe('');
    expect(() => structuredClone(preview)).not.toThrow();
  });
});
