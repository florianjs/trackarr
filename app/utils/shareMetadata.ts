import { EMERGENCY_PATH } from '../../shared/utils/remotePanic';

/** The emergency page must stay available without loading site branding. */
export function shouldLoadShareBranding(path: string): boolean {
  return path.replace(/\/+$/, '').toLowerCase() !== EMERGENCY_PATH;
}

/** Login redirects and URL parameters are not part of the shared site identity. */
export function publicShareUrl(request: URL): string {
  const url = new URL(request.origin);
  if (!['/auth/login', '/auth/register'].includes(request.pathname)) {
    url.pathname = request.pathname;
  }
  return url.href;
}

/** Reuse the public branding image or the bundled icon. */
export function publicShareImage(request: URL, brandingImage?: string | null): string {
  if (brandingImage) {
    try {
      const image = new URL(brandingImage, request.origin);
      if ((image.origin === request.origin || image.protocol === 'https:') && !image.username && !image.password) {
        return image.href;
      }
    } catch { /* The bundled icon also works with legacy branding settings. */ }
  }
  return new URL('/apple-touch-icon.png', request.origin).href;
}
