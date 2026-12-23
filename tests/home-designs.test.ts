import { siteIcons } from '../app/utils/siteIcons';
import { isTrackarrMark, isTrackarrName, resolveSiteLogo, TRACKARR_LOGO } from '../shared/utils/brand';
import { reactive } from 'vue';
import { copyAppearance } from '../app/composables/useAppearance';
import { homeExcerpt, releaseExcerpt } from '../shared/utils/homeExcerpt';
import { describe, expect, it } from 'vitest';
import { DEFAULT_APPEARANCE, HOME_DESIGNS, homeSchema, parseAppearance, resolveHeader } from '../shared/utils/appearance';
import { homeSlides, posterFilms } from '../app/utils/home';

const home = DEFAULT_APPEARANCE.home;
const poster = 'poster-0123456789abcdef.webp';
const release = { infoHash: 'abc', name: 'Nord.2025.1080p.WEB', size: 1024, category: 'Film', poster };

describe('home design', () => {
  it('uses Cinema for old and new settings and keeps the selected header and content', () => {
    expect(HOME_DESIGNS).toEqual(['cinema']);
    expect(resolveHeader(parseAppearance({ preset: 'forest' }).home)).toBe('glass');
    for (const design of ['crystal', 'gallery', 'classic', 'editorial', 'cinema']) {
      const converted = homeSchema.parse({ ...home, design, title: 'Featured', header: 'solid' });
      expect(converted).toMatchObject({ design: 'cinema', title: 'Featured' });
      expect(resolveHeader(converted)).toBe('solid');
    }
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
      info: { year: '2025', category: 'Film', size: 1024 },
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

  it('reads the platform or file format whatever its case', () => {
    const format = (name: string) => posterFilms([{ ...release, name }])[0]?.info?.format;
    expect([format('Album.flac'), format('Game.XBOX'), format('Tool.MacOS.v2')]).toEqual(['FLAC', 'Xbox', 'macOS']);
    expect(format('Nord.2025.1080p.WEB')).toBeUndefined();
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

describe('featured releases', () => {
  const a = '1'.repeat(40);
  const b = '2'.repeat(40);
  const films = posterFilms([{ ...release, infoHash: a, description: 'Original' }, { ...release, infoHash: b, name: 'South' }]);
  const rule = { sort: 'latest' as const, category: '', bannerOnly: false, limit: 1 };
  const captions = [{ hash: a, title: 'North', text: 'Default' }, { hash: a, title: '', text: 'Français', locale: 'fr' as const }];

  it('associates copy by hash and language across rule and ordering changes', () => {
    const settings = homeSchema.parse({ ...home, rule, captions, picks: [b, a] });
    expect(parseAppearance({ home: settings }).home).toEqual(settings);
    expect(homeSlides(settings, films, null, '', 'fr')).toMatchObject([{ name: 'North', description: 'Français' }]);
    expect(homeSlides({ ...settings, source: 'manual' }, films, null, '', 'it')).toMatchObject([
      { name: 'South', href: '/torrents/' + b }, { name: 'North', description: 'Default', href: '/torrents/' + a },
    ]);
    expect(films[0]?.description).toBe('Original');
  });

  it('supports a localized standalone announcement and drops unavailable picks', () => {
    const settings = homeSchema.parse({ ...home, source: 'manual', title: 'Site', captions: [{ locale: 'fr', title: '', text: 'Bonjour' }] });
    expect(homeSlides(settings, [], null, '', 'fr')[0]).toMatchObject({ name: 'Site', description: 'Bonjour' });
    expect(homeSlides({ ...settings, picks: [a] }, [], null, 'Welcome', 'fr')[0]?.name).toBe('Welcome');
  });

  it('rejects invalid rules, duplicated picks, unsafe paths and ambiguous translations', () => {
    for (const patch of [
      { rule: { ...rule, sort: 'untrusted' } }, { rule: { ...rule, limit: 0 } }, { rule: { ...rule, limit: 9 } },
      { picks: [a, a] }, { picks: ['../hash'] }, { captions: [...captions, captions[1]] },
      { captions: [{ ...captions[0], text: 'a'.repeat(281) }] }, { captions: [{ ...captions[0], locale: 'unknown' }] },
    ]) expect(homeSchema.safeParse({ ...home, ...patch }).success).toBe(false);
  });
});

describe('Trackarr branding', () => {
  it('lets a custom favicon take precedence over every built-in tab icon', () => {
    expect(siteIcons().map(icon => icon.href)).toEqual(['/favicon.svg', '/favicon.ico', '/apple-touch-icon.png']);
    expect(siteIcons('/uploads/site.webp')).toEqual([{ rel: 'icon', href: '/uploads/site.webp' }]);
  });

  it('updates the old built-in icon without replacing custom artwork', () => {
    expect(resolveSiteLogo('trackarr:hydra')).toBe('trackarr:kraken');
    expect(resolveSiteLogo(null)).toBe(TRACKARR_LOGO);
    expect(resolveSiteLogo('ph:star')).toBe('ph:star');
    expect(isTrackarrMark('trackarr:hydra', '/uploads/logo.webp')).toBe(false);
  });

  it('uses the Kraken by default and respects custom artwork and typography', () => {
    expect(isTrackarrMark()).toBe(true);
    expect(isTrackarrMark(TRACKARR_LOGO)).toBe(true);
    expect(isTrackarrMark(TRACKARR_LOGO, '/uploads/logo.webp')).toBe(false);
    expect(isTrackarrMark('ph:broadcast-bold')).toBe(false);
    expect(isTrackarrName('TRACKARR')).toBe(true);
    expect(isTrackarrName('My tracker')).toBe(false);
    expect(isTrackarrName('Trackarr', '#123456')).toBe(false);
    expect(isTrackarrName('Trackarr', null, false)).toBe(false);
  });
});
