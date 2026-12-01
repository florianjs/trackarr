/**
 * Published releases, read from GitHub and kept for a few hours: the admin
 * banner asks on every page, GitHub must not be asked that often (60 requests
 * an hour without a token).
 *
 * Set UPDATE_CHECK=false to never contact GitHub (the admin panel then shows
 * no update notice, security ones included).
 */

import pkg from '../../package.json';
import {
  type MissedRelease,
  type ReleaseInfo,
  type ReleaseStatus,
  missedReleases,
  summarizeReleases,
} from '../../shared/utils/releases';

// UPDATE_CHECK_URL: tests and forks point it at their own release list
const releasesUrl = () =>
  process.env.UPDATE_CHECK_URL || 'https://api.github.com/repos/florianjs/trackarr/releases?per_page=30';
const TTL_MS = 6 * 60 * 60 * 1000;
/** A forced check (the refresh button) is still not sent more often than this */
const MIN_REFRESH_MS = 60 * 1000;
/** After a failed check (GitHub unreachable), wait before trying again */
const RETRY_MS = 5 * 60 * 1000;

interface GitHubRelease {
  tag_name: string;
  name: string | null;
  published_at: string | null;
  html_url: string;
  body: string | null;
  draft: boolean;
  prerelease: boolean;
}

let cache: { at: number; releases: ReleaseInfo[] } | null = null;
let lastAttemptAt = 0;
let pending: Promise<void> | null = null;

async function refresh(): Promise<void> {
  try {
    const response = await fetch(releasesUrl(), {
      headers: {
        Accept: 'application/vnd.github+json',
        'User-Agent': 'Trackarr-Admin',
      },
      signal: AbortSignal.timeout(8000),
    });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const body = (await response.json()) as GitHubRelease[];
    cache = {
      at: Date.now(),
      releases: body
        .filter((release) => !release.draft && !release.prerelease)
        .map((release) => ({
          version: release.tag_name,
          name: release.name ?? release.tag_name,
          publishedAt: release.published_at ?? '',
          url: release.html_url,
          notes: release.body ?? '',
        })),
    };
  } catch (error) {
    // Keep what we had: a failed check must not hide a known security update
    console.error('Failed to check for updates:', (error as Error).message);
  }
}

export interface CheckedReleaseStatus extends ReleaseStatus {
  /** When GitHub was last read, null when it never was */
  checkedAt: string | null;
}

export async function getReleaseStatus(force = false): Promise<CheckedReleaseStatus> {
  const enabled = process.env.UPDATE_CHECK !== 'false';
  const now = Date.now();
  const stale = !cache || now - cache.at > TTL_MS;
  // An unreachable GitHub must not cost every admin page a timeout
  const mayTry = now - lastAttemptAt > (force ? MIN_REFRESH_MS : RETRY_MS);
  if (enabled && (stale || force) && mayTry) {
    lastAttemptAt = now;
    // Concurrent callers share one request
    pending ??= refresh().finally(() => {
      pending = null;
    });
    await pending;
  } else if (pending) {
    await pending;
  }

  const status = summarizeReleases(pkg.version, cache?.releases ?? []);
  if (status.securityUpdate) void announceSecurityUpdate(status);

  return {
    ...status,
    checkedAt: cache ? new Date(cache.at).toISOString() : null,
  };
}

/** Notes longer than this are cut: the full text stays one click away on GitHub */
const MAX_NOTES_CHARS = 20_000;
const cut = (text: string) =>
  text.length > MAX_NOTES_CHARS ? `${text.slice(0, MAX_NOTES_CHARS)}\n\n…` : text;
/** An instance years behind still gets a readable list */
const MAX_MISSED_RELEASES = 30;

/**
 * The releases this instance has not installed, oldest first, with their
 * notes: what changed and the manual steps to take when updating. Same cache
 * as getReleaseStatus().
 */
export async function getMissedReleases(): Promise<{ currentVersion: string; releases: MissedRelease[] }> {
  await getReleaseStatus();
  const releases = missedReleases(pkg.version, cache?.releases ?? [])
    .slice(-MAX_MISSED_RELEASES)
    .map((release) => ({
      ...release,
      notes: cut(release.notes),
      otherNotes: cut(release.otherNotes),
      upgradeNotes: cut(release.upgradeNotes),
    }));
  return { currentVersion: pkg.version, releases };
}

/**
 * Tell the admins once per security release, on the channels they already
 * watch (inbox, Discord, Slack): the banner only reaches those who log in.
 */
async function announceSecurityUpdate(status: ReleaseStatus): Promise<void> {
  const newest = status.securityReleases[0];
  if (!newest) return;
  try {
    const { redis } = await import('../redis/client');
    // Kept a year: long enough that nobody is told twice about one release
    const first = await redis.set(`updates:announced:${newest.version}`, '1', 'EX', 365 * 86400, 'NX');
    if (first !== 'OK') return;
    const { SecurityAlertType, sendSecurityAlert } = await import('./alerts');
    await sendSecurityAlert(
      SecurityAlertType.SECURITY_UPDATE_AVAILABLE,
      {
        title: `Security update available: ${newest.version}`,
        description: `This instance runs v${status.currentVersion}. ${status.securityReleases.length} published release(s) fix security issues: update as soon as possible (Admin, Security, Version & Updates).`,
        details: { releases: status.securityReleases.map((release) => release.version), notes: newest.url },
      },
      `release:${newest.version}`
    );
  } catch (error) {
    console.error('Security update not announced:', (error as Error).message);
  }
}
