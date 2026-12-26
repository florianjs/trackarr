interface Held { id: string; createdAt: string; release?: unknown }

/**
 * Messages loaded with "earlier" that a refresh of the latest page would drop.
 * An announcement stays only while the server still shows it, as it shows it
 * now: its torrent may be withdrawn, or its uploader private, since it loaded.
 */
export function olderThanPage<T extends Held>(current: T[], page: T[], releases: Record<string, NonNullable<T['release']>> = {}): T[] {
  const first = page[0];
  if (!first) return [];
  return current.flatMap((m) => {
    if (m.createdAt >= first.createdAt) return [];
    if (!m.release) return [m];
    const release = releases[m.id];
    return release ? [{ ...m, release }] : [];
  });
}

/** Where the server must check again the announcements held, if there are any */
export const oldestRelease = (held: Held[] = []) => held.find((m) => m.release)?.createdAt;
