import { DEFAULT_AUTH_SUBTITLE } from '../../shared/utils/brand';

/** Fields of /api/branding the sign-in and sign-up pages show */
export interface AuthBranding {
  siteName: string;
  siteLogo: string;
  siteLogoImage: string | null;
  siteFavicon: string | null;
  authTitle: string | null;
  authSubtitle: string | null;
}

const entities: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", '#39': "'", nbsp: ' ' };

/** Branding is sanitized rich text on the page, while metadata needs plain text. */
export function plainBrandingText(value?: string | null) {
  return value
    ?.replace(/<(?:br\s*\/?>|\/(?:p|div|h[1-6]|li)\s*>)/gi, ' ')
    .replace(/<[^>]*>/g, '')
    .replace(/&(amp|lt|gt|quot|apos|#39|nbsp);/g, (_match, entity: string) => entities[entity]!)
    .replace(/\s+/g, ' ')
    .trim();
}

export function authDocumentTitle(branding?: Pick<AuthBranding, 'authTitle' | 'siteName'> | null): string {
  return plainBrandingText(branding?.authTitle) || plainBrandingText(branding?.siteName) || 'Trackarr';
}

export function authDocumentDescription(branding?: Pick<AuthBranding, 'authSubtitle'> & { siteSubtitle?: string | null } | null): string | undefined {
  // The defaults (kind of site, version number) are not for link previews,
  // which are seen outside the site
  const written = (value: string | undefined, isDefault: boolean) => (value && !isDefault ? value : undefined);
  const login = plainBrandingText(branding?.authSubtitle);
  const site = plainBrandingText(branding?.siteSubtitle);
  return written(login, login === DEFAULT_AUTH_SUBTITLE) ?? written(site, /^v\d+\.\d+\.\d+/.test(site ?? ''));
}
