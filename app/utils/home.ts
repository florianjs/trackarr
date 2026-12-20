import { homeExcerpt } from '../../shared/utils/homeExcerpt';
import { formatSize } from './format';
import type { ComputedRef, InjectionKey } from 'vue';
import { HOME_DESIGNS, HOME_HEADERS, type HomeSettings } from '../../shared/utils/appearance';

export const homeSettingsKey: InjectionKey<ComputedRef<HomeSettings>> = Symbol.for('trackarr.homeSettings');
export type HomeOverride = Partial<Pick<HomeSettings, 'design' | 'header'>>;

// Only these two enum values may come from the development browser.
export function withHomeOverride(site: HomeSettings, local?: HomeOverride | null): HomeSettings {
  if (!local) return site;
  return {
    ...site,
    design: local.design && HOME_DESIGNS.includes(local.design) ? local.design : site.design,
    header: local.header && HOME_HEADERS.includes(local.header) ? local.header : site.header,
  };
}

export interface HomeBranding {
  siteName?: string;
  siteLogo?: string;
  siteLogoImage?: string | null;
  siteNameColor?: string | null;
  siteNameBold?: boolean;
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

export function homeSlides(home: HomeSettings, films: HomeFilm[], banner: string | null, greeting: string): HomeFilm[] {
  if (home.source === 'auto' && films.length) return films.slice(0, 5);
  const manual = home.source === 'manual';
  const selected = manual && home.bannerHash ? films.find(f => f.href === '/torrents/' + home.bannerHash) : undefined;
  const image = selected?.backdrop || banner || '/images/designs/horizon.webp';
  return [{
    name: (manual && home.title) || greeting,
    description: manual ? homeExcerpt(home.description) : '',
    details: [],
    image, backdrop: image,
  }];
}

export const designIcons = {
  cinema: 'ph:film-slate', crystal: 'ph:diamond', gallery: 'ph:cards-three',
  editorial: 'ph:book-open', classic: 'ph:sidebar-simple',
};
