/**
 * Announce URLs written into downloaded .torrent files.
 *
 * TRACKER_BACKUP_HTTP_URLS is the operator's explicit list of HA replicas.
 * Each gets the same passkey. Never derive it from links or imported metadata.
 * The client decides when to retry each tier (BEP 12 and BEP 27).
 */

/** Ignore malformed entries without logging a URL that might contain credentials. */
export function trackerBackupUrls(value = process.env.TRACKER_BACKUP_HTTP_URLS): string[] {
  const replicas = new Set<string>();
  for (const entry of (value || '').split(',')) {
    const raw = entry.trim();
    if (!raw) continue;
    const url = URL.canParse(raw) ? new URL(raw) : null;
    if (!url || !/^https?:\/\/[^/]/i.test(raw) || /[\s\\#]/.test(raw) ||
        url.username || url.password || [...url.searchParams.keys()].some(k => k.toLowerCase() === 'passkey')) {
      console.warn('[Tracker] Ignoring invalid TRACKER_BACKUP_HTTP_URLS entry');
      continue;
    }
    replicas.add(url.href);
  }
  return [...replicas];
}

function withPasskey(url: string, passkey: string): Buffer {
  const parsed = new URL(url);
  parsed.searchParams.set('passkey', passkey);
  return Buffer.from(parsed.toString());
}

/** Point a decoded torrent at our tracker(s) with the user's passkey. */
export function personalizeAnnounce(
  decoded: Record<string, unknown>,
  primaryUrl: string,
  backupUrls: string[],
  passkey: string
): void {
  const primary = withPasskey(primaryUrl, passkey);
  decoded.announce = primary;

  const secure = new URL(primaryUrl).protocol === 'https:';
  const tiers = [[primary]];
  for (const url of backupUrls) {
    if (secure && new URL(url).protocol !== 'https:') continue;
    const backup = withPasskey(url, passkey);
    if (!primary.equals(backup)) tiers.push([backup]);
  }
  // An old torrent may already have a list. Never retain any of its tiers.
  if (tiers.length > 1 || 'announce-list' in decoded) decoded['announce-list'] = tiers;
}
