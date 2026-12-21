import { formatSize } from './format';
import type { ComputedRef, InjectionKey, Ref } from 'vue';
import { type HomeSettings } from '../../shared/utils/appearance';

export const homeSettingsKey: InjectionKey<ComputedRef<HomeSettings>> = Symbol.for('trackarr.homeSettings');

export const previewLanguageKey: InjectionKey<Ref<string>> = Symbol('homePreviewLanguage');

export interface HomeBranding {
  siteName?: string;
  siteLogo?: string;
  siteLogoImage?: string | null;
  siteNameColor?: string | null;
  siteNameBold?: boolean;
  trophiesEnabled?: boolean;
  shoutboxEnabled?: boolean;
}

export interface DashboardAccount {
  uploaded: number;
  downloaded: number;
  memberSince: string | null;
  points: number | null;
  seeding: number;
  leeching: number;
  hnr: number;
}

export interface HomeFilm {
  name: string;
  image: string;
  backdrop?: string;
  details: string[];
  quality?: string;
  description?: string;
  href?: string;
}

export interface HomePoster {
  infoHash: string;
  name: string;
  poster: string | null;
  banner?: string | null;
  pinned?: boolean;
  description?: string | null;
  size: number;
  category: string | null;
}

export interface HomePosters {
  latest?: HomePoster[];
  featured?: { rows: HomePoster[]; settings: Partial<HomeSettings> };
  rankings?: {
    downloads: (HomePoster & { downloads: number; comments: number })[];
    comments: (HomePoster & { downloads: number; comments: number })[];
  };
}

// Keep release names on the torrent page. Use only facts in the local listing.
export function posterFilms(rows: HomePoster[]): HomeFilm[] {
  return rows.flatMap(({ infoHash, name, poster, banner, size, category, description }) => {
    const cover = poster && /^poster-[a-f0-9]{16}\.webp$/.test(poster) ? '/uploads/' + poster : undefined;
    const backdrop = banner && /^banner-[a-f0-9]{16}\.webp$/.test(banner) ? '/uploads/' + banner : undefined;
    const image = cover || backdrop;
    if (!image) return [];
    const label = name.replace(/[._]+/g, ' ').trim();
    const year = label.match(/\b(?:19|20)\d{2}\b/);
    const quality = label.match(/\b(?:2160p|1080p|720p|4K)\b/i);
    const title = label.split(/\s+(?=[([]?(?:(?:19|20)\d{2}|2160p|1080p|720p|4K)\b)/i)[0]!;
    return [{
      name: title || name,
      image, backdrop, description: description || undefined,
      href: '/torrents/' + infoHash,
      details: [year?.[0], category, formatSize(size)].filter((value): value is string => !!value),
      quality: quality?.[0],
    }];
  });
}

export function homeSlides(home: HomeSettings, films: HomeFilm[], banner: string | null, greeting: string, locale = ''): HomeFilm[] {
  const caption = (hash: string | undefined, lang?: string) =>
    home.captions?.find(c => c.hash === hash && c.locale === lang);
  const chosen = home.source === 'manual'
    ? (home.picks ?? []).flatMap(hash => films.filter(f => f.href === '/torrents/' + hash))
    : films.slice(0, home.rule?.limit ?? 5);
  if (chosen.length) return chosen.map(film => {
    const hash = film.href?.slice('/torrents/'.length);
    const local = caption(hash, locale);
    const base = caption(hash);
    return {
      ...film, name: local?.title.trim() || base?.title.trim() || film.name,
      description: local?.text.trim() || base?.text.trim() || film.description,
    };
  });
  const manual = home.source === 'manual' && !home.picks?.length;
  const local = manual ? caption(undefined, locale) : undefined;
  const selected = manual && home.bannerHash ? films.find(f => f.href === '/torrents/' + home.bannerHash) : undefined;
  const image = selected?.backdrop || banner || '/images/designs/horizon.webp';
  return [{
    name: local?.title.trim() || (manual && home.title) || greeting,
    description: local?.text.trim() || (manual ? home.description.trim() : ''),
    details: [],
    image, backdrop: image,
  }];
}
