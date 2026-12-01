/**
 * Releases published on GitHub, compared with the running version. A release
 * whose notes have a "Security" heading is a security release: admins of an
 * instance that has not installed it yet get a red banner on every page.
 *
 * Publishing one (maintainers): put the fixes under a `## Security` heading
 * in the body of the release pull request. Nothing else is needed.
 */

export interface ReleaseInfo {
  /** Tag, e.g. "v1.4.1" */
  version: string;
  name: string;
  publishedAt: string;
  url: string;
  notes: string;
}

export interface ReleaseStatus {
  currentVersion: string;
  /** Newest published release, whether or not it is newer than this instance */
  latestRelease: ReleaseInfo | null;
  updateAvailable: boolean;
  /** At least one release newer than this instance fixes security issues */
  securityUpdate: boolean;
  /** Those releases, newest first */
  securityReleases: Pick<ReleaseInfo, 'version' | 'url' | 'publishedAt'>[];
}

/**
 * Compare two versions ("1.4.0", "v1.10.2")
 * Returns: 1 if a > b, -1 if a < b, 0 if equal
 */
export function compareVersions(a: string, b: string): number {
  const parts = (version: string) =>
    version
      .trim()
      .replace(/^v/i, '')
      .split('.')
      .map((part) => Number.parseInt(part, 10) || 0);
  const partsA = parts(a);
  const partsB = parts(b);

  for (let i = 0; i < Math.max(partsA.length, partsB.length); i++) {
    const numA = partsA[i] || 0;
    const numB = partsB[i] || 0;
    if (numA > numB) return 1;
    if (numA < numB) return -1;
  }
  return 0;
}

// A Markdown heading starting with "Security", after an optional emoji:
// "## Security", "### 🔒 Security fixes". Not a sentence that mentions it.
const SECURITY_HEADING = /^#{1,6}[ \t]+(?:[^\p{L}\p{N}\s]+[ \t]*)?security\b/imu;

export function isSecurityRelease(notes: string | null | undefined): boolean {
  return Boolean(notes) && SECURITY_HEADING.test(notes!);
}

/** What an instance running `currentVersion` is missing, given the published releases */
export function summarizeReleases(currentVersion: string, releases: ReleaseInfo[]): ReleaseStatus {
  const sorted = [...releases].sort((a, b) => compareVersions(b.version, a.version));
  const newer = sorted.filter((release) => compareVersions(release.version, currentVersion) > 0);
  const securityReleases = newer
    .filter((release) => isSecurityRelease(release.notes))
    .map(({ version, url, publishedAt }) => ({ version, url, publishedAt }));

  return {
    currentVersion,
    latestRelease: sorted[0] ?? null,
    updateAvailable: newer.length > 0,
    securityUpdate: securityReleases.length > 0,
    securityReleases,
  };
}
