/**
 * What the upload and edit forms do with the poster (issue #168). The image
 * itself is always stored on this site: a file is uploaded, a TMDB poster is
 * fetched by the server, never shown from TMDB in the browser.
 */
export type PosterChoice =
  | { kind: 'keep' }
  | { kind: 'remove' }
  | { kind: 'file'; file: File }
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
    form.append('image', choice.file);
    return (await $fetch<Record<string, string>>(url, { method: 'POST', body: form }))[kind];
  }
  if (kind === 'banner') throw new Error('Banners require a local file');
  return (
    await $fetch<{ poster: string }>(url, {
      method: 'POST',
      body: { source: 'tmdb', tmdbId: choice.tmdbId, kind: choice.mediaKind },
    })
  ).poster;
}
