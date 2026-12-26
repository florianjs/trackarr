interface Held { id: string; createdAt: string; release?: unknown }
interface Checked<T extends Held> {
  /** Announcements still shown, by message, as the server shows them now */
  releases?: Record<string, NonNullable<T['release']>>;
  /** Set when there were too many to check: nothing before this date was */
  releasesFrom?: string;
}

/**
 * Messages loaded with "earlier" that a refresh of the latest page would drop.
 * An announcement stays only while the server still shows it: its torrent may
 * be withdrawn, or its uploader private, since it loaded.
 *
 * `from` is what the refresh asked to check. Older announcements arrived while
 * it was running, and wait for the next one. Messages before `releasesFrom` are
 * all dropped: "earlier" loads them again, up to date.
 */
export function olderThanPage<T extends Held>(current: T[], page: T[], from?: string, checked: Checked<T> = {}): T[] {
  const first = page[0];
  if (!first) return [];
  const { releases = {}, releasesFrom } = checked;
  return current.flatMap((m) => {
    if (m.createdAt >= first.createdAt || (releasesFrom && m.createdAt < releasesFrom)) return [];
    if (!m.release || !from || m.createdAt < from) return [m];
    const release = releases[m.id];
    return release ? [{ ...m, release }] : [];
  });
}

/** Where the server must check again the announcements held, if there are any */
export const oldestRelease = (held: Held[] = []) => held.find((m) => m.release)?.createdAt;
