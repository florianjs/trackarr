import { describe, expect, it } from 'vitest';
import en from '../i18n/locales/en/appearance.json';
import { filmBadge, filmFacts, posterFilms } from '../app/utils/home';
import { DEFAULT_APPEARANCE, HOME_BLOCKS, homeSchema, homeSections } from '../shared/utils/appearance';
import { BLOCK_OPTIONS, blockOptions, cleanOptions, type OptionField } from '../shared/utils/homeOptions';

describe('options of the home blocks', () => {
  it('knows every block and names every option and choice', () => {
    expect(Object.keys(BLOCK_OPTIONS).sort()).toEqual([...HOME_BLOCKS].sort());
    const { fields, values } = en.appearance.options;
    for (const options of Object.values(BLOCK_OPTIONS)) {
      for (const [name, field] of Object.entries<OptionField>(options)) {
        expect(fields).toHaveProperty(name);
        if ('values' in field) for (const value of field.values) expect(values).toHaveProperty(value);
      }
    }
  });

  it('stores only valid values that differ from the shipped look', () => {
    expect(cleanOptions('comments', { count: 3, size: 'medium', categories: [] })).toBeUndefined();
    expect(cleanOptions('comments', { count: 9, size: 'huge', numbers: 'no', other: 1, constructor: 1 })).toEqual({ count: 9 });
    expect(cleanOptions('comments', { count: 25 })).toBeUndefined();
    expect(cleanOptions('comments', { count: 4.5 })).toBeUndefined();
    expect(cleanOptions('downloads', { cover: 'huge' })).toEqual({ cover: 'huge' });
    expect(cleanOptions('comments', { cover: 'auto' })).toBeUndefined();
    expect(cleanOptions('downloads', { cover: '900px' })).toBeUndefined();
    expect(cleanOptions('latest', { facts: ['age', 'size', 'password'] })).toEqual({ facts: ['size', 'age'] });
    expect(cleanOptions('latest', { facts: [] })).toEqual({ facts: [] });
    expect(cleanOptions('shelf', { categories: ['a-1', 'a-1', '../x', 4] })).toEqual({ categories: ['a-1'] });
    for (const junk of [null, 'x', 4, []]) expect(cleanOptions('shelf', junk)).toBeUndefined();
  });

  it('fills the rest with the defaults', () => {
    const options = blockOptions('comments', { count: 12 });
    expect(options).toMatchObject({ count: 12, size: 'medium', categories: [], numbers: true });
    expect(blockOptions('downloads').count).toBe(6);
  });

  it('goes through the saved settings, and never loses the page over an option', () => {
    const sections = [{ id: 'shelf', visible: true, options: { scroll: 'marquee', gone: true } }, { id: 'hero', visible: true, options: 'broken' }];
    const home = homeSchema.parse({ ...DEFAULT_APPEARANCE.home, sections });
    expect(home.sections).toEqual([{ id: 'shelf', visible: true, options: { scroll: 'marquee' } }, { id: 'hero', visible: true }]);
    expect(homeSections(home).find((row) => row.id === 'shelf2')?.visible).toBe(false);
  });
});

it('shows the chosen facts, with the platform for a game', () => {
  const poster = 'poster-0123456789abcdef.webp';
  const [film, game] = posterFilms([
    { infoHash: 'a', name: 'Nord.2025.1080p.WEB', size: 1024, category: 'Film', poster, banner: null, seeders: 4, leechers: 0 },
    { infoHash: 'b', name: 'Starfall 2026 PC', size: 2048, category: 'Games', poster, banner: null },
  ]);
  expect(filmBadge(film!, ['quality', 'format'])).toBe('1080p');
  expect(filmBadge(game!, ['quality', 'format'])).toBe('PC');
  expect(filmBadge(game!, ['quality'])).toBeUndefined();
  expect(filmFacts(film!, ['quality', 'year', 'seeders', 'leechers'])).toEqual(['2025']);
  expect(filmFacts(game!, ['category', 'seeders'])).toEqual(['Games']);
});
