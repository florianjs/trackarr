import { describe, expect, it } from 'vitest';
import { authDocumentDescription } from '../app/utils/authBranding';
import { publicShareImage, publicShareUrl, shouldLoadShareBranding } from '../app/utils/shareMetadata';

describe('shared URL metadata', () => {
  const request = new URL('https://tracker.example/auth/login?redirect=%2Fforum');

  it('skips the branding read on the emergency page and its routing variants', () => {
    expect(shouldLoadShareBranding('/emergency')).toBe(false);
    expect(shouldLoadShareBranding('/Emergency/')).toBe(false);
    expect(shouldLoadShareBranding('/auth/login')).toBe(true);
  });

  it('uses the site URL for an authentication redirect', () => {
    expect(publicShareUrl(request)).toBe('https://tracker.example/');
  });

  it('keeps the path while removing query parameters and fragments', () => {
    expect(publicShareUrl(new URL('https://tracker.example/forum?sort=recent#latest')))
      .toBe('https://tracker.example/forum');
  });

  it('resolves a local branding image to a public absolute URL', () => {
    expect(publicShareImage(request, '/uploads/banner.webp')).toBe('https://tracker.example/uploads/banner.webp');
  });

  it('uses the bundled icon when the branding URL cannot be used', () => {
    expect(publicShareImage(request, 'data:image/png;base64,abc')).toBe('https://tracker.example/apple-touch-icon.png');
  });

  it('describes the site only with words an admin wrote', () => {
    const none = { authSubtitle: 'Private BitTorrent Tracker', siteSubtitle: 'v2.5.2' };
    expect(authDocumentDescription(none)).toBeUndefined();
    expect(authDocumentDescription({ ...none, siteSubtitle: 'A quiet place' })).toBe('A quiet place');
    expect(authDocumentDescription({ ...none, authSubtitle: 'Members <b>only</b>' })).toBe('Members only');
  });
});
