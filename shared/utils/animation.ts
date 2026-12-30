export const animationProviders = ['anilist', 'tvmaze'] as const;
export type AnimationProvider = typeof animationProviders[number];
export const animationNames = { anilist: 'AniList', tvmaze: 'TVmaze' } as const;

export interface PosterSearchResult {
  id: number;
  kind: 'movie' | 'tv';
  title: string;
  originalTitle: string | null;
  year: number | null;
  hasPoster: boolean;
  malId?: number;
}
