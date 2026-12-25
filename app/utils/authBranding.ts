/** Fields of /api/branding the sign-in and sign-up pages show */
export interface AuthBranding {
  siteName: string;
  siteLogo: string;
  siteLogoImage: string | null;
  siteFavicon: string | null;
  authTitle: string | null;
  authSubtitle: string | null;
}

/** Branding is sanitized rich text on the page, but the tab needs plain text. */
export function authDocumentTitle(branding?: Pick<AuthBranding, 'authTitle' | 'siteName'> | null): string {
  const entities: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", '#39': "'", nbsp: ' ' };
  const plainText = (value?: string | null) => value
    ?.replace(/<(?:br\s*\/?>|\/(?:p|div|h[1-6]|li)\s*>)/gi, ' ')
    .replace(/<[^>]*>/g, '')
    .replace(/&(amp|lt|gt|quot|apos|#39|nbsp);/g, (_match, entity: string) => entities[entity]!)
    .replace(/\s+/g, ' ')
    .trim();

  return plainText(branding?.authTitle) || plainText(branding?.siteName) || 'Trackarr';
}
