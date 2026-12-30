import type { AnimationProvider } from '../../shared/utils/animation';
import { toWebP } from './webp';
/**
 * What the upload and edit forms do with the poster (issue #168). The image
 * itself is always stored on this site: a file is uploaded, a remote poster is
 * fetched by the server, never loaded from a provider in the browser.
 */
export type PosterChoice =
  | { kind: 'keep' }
  | { kind: 'remove' }
  | { kind: 'file'; file: File }
  | { kind: AnimationProvider; providerId: number; label: string }
  | { kind: 'tmdb'; tmdbId?: number; mediaKind?: 'movie' | 'tv'; label?: string };

export const POSTER_ACCEPT = 'image/png,image/jpeg,image/webp';
export const POSTER_MAX_BYTES = 10 * 1024 * 1024;

/** Apply the choice to a saved torrent; returns the new poster name (or null) */
export async function applyPosterChoice(infoHash: string, choice: PosterChoice, kind: 'poster' | 'banner' = 'poster'): Promise<string | null | undefined> {
  const url = `/api/torrents/${infoHash}/${kind}`;
  if (choice.kind === 'keep') return undefined;
  if (choice.kind === 'remove') {
    await $fetch(url, { method: 'DELETE' });
    return null;
  }
  if (choice.kind === 'file') {
    const form = new FormData();
    form.append('image', await toWebP(choice.file, kind));
    return (await $fetch<Record<string, string>>(url, { method: 'POST', body: form }))[kind];
  }
  if (kind === 'banner') throw new Error('Banners require a local file');
  return (
    await $fetch<{ poster: string }>(url, {
      method: 'POST',
      body: choice.kind === 'tmdb'
        ? { source: 'tmdb', tmdbId: choice.tmdbId, kind: choice.mediaKind }
        : { source: choice.kind, providerId: choice.providerId },
    })
  ).poster;
}

// The upload has already succeeded. Report artwork failures independently.
export async function saveUploadArtwork(
  hash: string, poster: PosterChoice, banner: PosterChoice,
  t: (key: string, values?: Record<string, string>) => string,
): Promise<string> {
  const issues: string[] = [];
  try {
    await applyPosterChoice(hash, poster);
  } catch {
    issues.push(t('poster.saveFailed', { reason: t('appearance.images.failed') }));
  }
  try {
    await applyPosterChoice(hash, banner, 'banner');
  } catch {
    issues.push(t('appearance.home.bannerFailed'));
  }
  return issues.join(' ');
}

export function uploadFailureKey(status?: number) {
  switch (status) {
    case 400: return 'upload.invalid';
    case 413: return 'upload.tooLarge';
    case 503: return 'upload.locked';
    default: return 'upload.failed';
  }
}
