import { describe, it, expect } from 'vitest';
import { categorySlug } from '../shared/utils/categorySlug';

const ID = '1a2b3c4d-5e6f-4a7b-8c9d-0e1f2a3b4c5d';
const OTHER = '9f8e7d6c-5b4a-4c3d-2e1f-0a9b8c7d6e5f';

describe('categorySlug', () => {
  it('keeps Latin names as before', () => {
    expect(categorySlug('Movies', ID)).toBe('movies');
    expect(categorySlug('Movies HD', ID)).toBe('movies-hd');
    expect(categorySlug('  UHD/4K  ', ID)).toBe('uhd-4k');
    expect(categorySlug('TV & Series!', ID)).toBe('tv-series');
  });

  it('keeps the letter of an accented one', () => {
    expect(categorySlug('Séries', ID)).toBe('series');
    expect(categorySlug('Animé', ID)).toBe('anime');
    expect(categorySlug('Dokumentarfilme über', ID)).toBe('dokumentarfilme-uber');
  });

  it('gives a name without Latin letters a slug of its own', () => {
    // Arabic, Japanese, Russian, Chinese: none has an ASCII letter
    for (const name of ['مسلسلات', 'أفلام', '映画', 'Фильмы', '电影']) {
      expect(categorySlug(name, ID), name).toBe('category-1a2b3c4d');
    }
  });

  it('never gives two such categories the same slug', () => {
    expect(categorySlug('مسلسلات', ID)).not.toBe(categorySlug('أفلام', OTHER));
    expect(categorySlug('مسلسلات', OTHER)).toBe('category-9f8e7d6c');
  });

  it('tells apart mixed names that share their Latin part', () => {
    expect(categorySlug('أفلام HD', ID)).toBe('hd-1a2b3c4d');
    expect(categorySlug('مسلسلات HD', OTHER)).toBe('hd-9f8e7d6c');
  });

  it('only ever returns lowercase ASCII letters, digits and hyphens', () => {
    for (const name of ['مسلسلات', 'Séries', '🎬', '---', '  ', 'أفلام 4K', 'ÆØÅ', 'İstanbul']) {
      const slug = categorySlug(name, ID);
      expect(slug, name).toMatch(/^[a-z0-9]+(-[a-z0-9]+)*$/);
    }
  });

  it('is stable for a category: the same name and id give the same slug', () => {
    expect(categorySlug('مسلسلات', ID)).toBe(categorySlug('مسلسلات', ID));
  });
});
