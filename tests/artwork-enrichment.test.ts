import { describe, expect, it } from 'vitest';
import { artworkPassSize, clampArtworkBatchLimit, DEFAULT_ARTWORK_CREDITS_VISIBLE, DEFAULT_ARTWORK_RELEASES_PER_HOUR, mayAutofillArtwork, nativeTmdbKind, selectedArtworkKinds } from '../shared/utils/artworkEnrichment';

describe('optional artwork enrichment policy', () => {
  it('is disabled by default when both independent settings are false', () => {
    expect(selectedArtworkKinds({ posters: false, banners: false })).toEqual([]);
  });

  it('uses only the native Newznab media category, never names or slugs', () => {
    expect(nativeTmdbKind(2040)).toBe('movie');
    expect(nativeTmdbKind(5030)).toBe('tv');
    expect(nativeTmdbKind(7000)).toBeNull();
    expect(nativeTmdbKind(null)).toBeNull();
  });

  it('keeps manual artwork and pending or inactive releases untouched', () => {
    expect(mayAutofillArtwork({ active: true, approved: true, current: 'poster-manual.webp', newznabId: 2000 })).toBe(false);
    expect(mayAutofillArtwork({ active: true, approved: false, current: null, newznabId: 2000 })).toBe(false);
    expect(mayAutofillArtwork({ active: false, approved: true, current: null, newznabId: 5000 })).toBe(false);
    expect(mayAutofillArtwork({ active: true, approved: true, current: null, newznabId: 2000 })).toBe(true);
  });

  it('accepts a positive administrator target without imposing a product ceiling', () => {
    expect(DEFAULT_ARTWORK_RELEASES_PER_HOUR).toBe(100);
    expect(DEFAULT_ARTWORK_CREDITS_VISIBLE).toBe(false);
    expect(clampArtworkBatchLimit(2000)).toBe(2000);
    expect(clampArtworkBatchLimit(2)).toBe(2);
    expect(clampArtworkBatchLimit(0)).toBe(DEFAULT_ARTWORK_RELEASES_PER_HOUR);
  });

  it('spreads a configured hourly budget over minute passes', () => {
    expect(artworkPassSize(1)).toBe(1);
    expect(artworkPassSize(60)).toBe(1);
    expect(artworkPassSize(100)).toBe(2);
    expect(artworkPassSize(120)).toBe(2);
    expect(artworkPassSize(300)).toBe(5);
  });
});
