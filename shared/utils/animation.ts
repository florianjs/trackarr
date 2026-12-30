export const animationProviders = ['anilist', 'tvmaze'] as const;
export type AnimationProvider = typeof animationProviders[number];
export const animationNames = { anilist: 'AniList', tvmaze: 'TVmaze' } as const;

export const titleSources = { tmdb: 'TMDB', ...animationNames } as const;
export type TitleSource = keyof typeof titleSources;

export interface PosterSearchResult {
  id: number;
  kind: 'movie' | 'tv';
  title: string;
  originalTitle: string | null;
  year: number | null;
  hasPoster: boolean;
  malId?: number;
  englishTitle?: string;
  overview?: string;
}

export function myAnimeListId(text: string) {
  const match = /^(?:mal:|https?:\/\/(?:www\.)?myanimelist\.net\/anime\/)(\d+)(?:[/?#].*)?$/i.exec(text.trim());
  return match ? Number(match[1]) : null;
}
