export type ArtworkKind = 'poster' | 'banner';
export type ArtworkMediaKind = 'movie' | 'tv';
export const DEFAULT_ARTWORK_RELEASES_PER_HOUR = 100;
export const DEFAULT_ARTWORK_CREDITS_VISIBLE = false;

export interface ArtworkEnrichmentSelection {
  posters: boolean;
  banners: boolean;
}

/** The configured Newznab family is the only accepted media-type source. */
export function nativeTmdbKind(newznabId: number | null): ArtworkMediaKind | null {
  if (!newznabId) return null;
  const root = Math.floor(newznabId / 1000) * 1000;
  if (root === 2000) return 'movie';
  if (root === 5000) return 'tv';
  return null;
}

export function selectedArtworkKinds(settings: ArtworkEnrichmentSelection): ArtworkKind[] {
  return [settings.posters ? 'poster' : null, settings.banners ? 'banner' : null]
    .filter((value): value is ArtworkKind => value !== null);
}

/** A pass is measured in releases, even if it fills both portrait and cover. */
export function clampArtworkBatchLimit(value: number): number {
  return Number.isSafeInteger(value) && value > 0 ? value : DEFAULT_ARTWORK_RELEASES_PER_HOUR;
}

/** Spread the hourly budget across the minute scheduler, never in a burst. */
export function artworkPassSize(hourlyLimit: number): number {
  return Math.max(1, Math.ceil(clampArtworkBatchLimit(hourlyLimit) / 60));
}

/** A non-destructive policy shared by the worker and its no-secret tests. */
export function mayAutofillArtwork(input: {
  active: boolean;
  approved: boolean;
  current: string | null;
  newznabId: number | null;
}): boolean {
  return input.active && input.approved && input.current === null && nativeTmdbKind(input.newznabId) !== null;
}
