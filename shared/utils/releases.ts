/**
 * Releases published on GitHub, compared with the running version. A release
 * whose notes have a "Security" heading is a security release: admins of an
 * instance that has not installed it yet get a red banner on every page.
 *
 * Publishing one (maintainers): put the fixes under a `## Security` heading
 * in the body of the release pull request. Nothing else is needed.
 *
 * A release that needs a manual step when updating (renamed variable, one-off
 * command, everyone logged out…) puts it under an `## Upgrade notes` heading
 * (or `## Breaking changes`, `## Migration`, `## Action required`): admins see
 * that section first, in an orange "action required" box, before updating.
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
  /** At least one release newer than this instance needs a manual step */
  actionRequired: boolean;
  /** Those releases, oldest first: the order to follow their notes in */
  actionReleases: Pick<ReleaseInfo, 'version' | 'url' | 'publishedAt'>[];
}

/** A release this instance has not installed, as the admin panel lists it */
export interface MissedRelease extends ReleaseInfo {
  security: boolean;
  actionRequired: boolean;
  /** The upgrade sections of the notes (Markdown), empty when there is none */
  upgradeNotes: string;
  /** The rest of the notes, shown under them (no section twice) */
  otherNotes: string;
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

// Same shape for the steps an update needs: "## Upgrade notes",
// "### ⚠️ Breaking changes", "## Migration", "## Action required",
// "## Upgrading from 1.5.x"
const UPGRADE_WORDS = String.raw`(?:upgrad(?:e|es|ing)|breaking|migrat(?:e|es|ion|ions|ing)|action[ \t]+required)\b`;
const UPGRADE_HEADING = new RegExp(String.raw`^#{1,6}[ \t]+(?:[^\p{L}\p{N}\s]+[ \t]*)?${UPGRADE_WORDS}`, 'imu');

/** The notes have an upgrade section (a heading inside a code block does not count) */
export function isUpgradeRelease(notes: string | null | undefined): boolean {
  return upgradeNotes(notes) !== '';
}

const HEADING_LINE = /^(#{1,6})[ \t]+/;

/**
 * Release notes split in two: the upgrade sections (each such heading and
 * what follows, up to the next heading of the same or a higher level), and
 * everything else. `upgrade` is empty when there is no such section.
 */
export function splitUpgradeNotes(notes: string | null | undefined): { upgrade: string; rest: string } {
  if (!notes) return { upgrade: '', rest: '' };
  const sections: string[] = [];
  const rest: string[] = [];
  let current: string[] | null = null;
  let level = 0;
  let inFence = false;
  for (const line of notes.replace(/\r\n?/g, '\n').split('\n')) {
    // A "#" inside a code block is not a heading
    if (/^[ \t]*(```|~~~)/.test(line)) inFence = !inFence;
    const heading = inFence ? null : HEADING_LINE.exec(line);
    if (heading) {
      const headingLevel = heading[1]!.length;
      if (current && headingLevel <= level) {
        sections.push(current.join('\n').trim());
        current = null;
      }
      if (!current && UPGRADE_HEADING.test(line)) {
        current = [];
        level = headingLevel;
      }
    }
    (current ?? rest).push(line);
  }
  if (current) sections.push(current.join('\n').trim());
  return {
    upgrade: sections.join('\n\n'),
    rest: rest.join('\n').replace(/\n{3,}/g, '\n\n').trim(),
  };
}

/** The upgrade sections of release notes, empty when there is none */
export function upgradeNotes(notes: string | null | undefined): string {
  return splitUpgradeNotes(notes).upgrade;
}

const versionOnly = ({ version, url, publishedAt }: ReleaseInfo) => ({ version, url, publishedAt });

/** Releases newer than `currentVersion`, oldest first: the order to update through */
export function missedReleases(currentVersion: string, releases: ReleaseInfo[]): MissedRelease[] {
  return releases
    .filter((release) => compareVersions(release.version, currentVersion) > 0)
    .sort((a, b) => compareVersions(a.version, b.version))
    .map((release) => {
      const { upgrade, rest } = splitUpgradeNotes(release.notes);
      return {
        ...release,
        security: isSecurityRelease(release.notes),
        actionRequired: upgrade !== '',
        upgradeNotes: upgrade,
        otherNotes: rest,
      };
    });
}

/** What an instance running `currentVersion` is missing, given the published releases */
export function summarizeReleases(currentVersion: string, releases: ReleaseInfo[]): ReleaseStatus {
  const sorted = [...releases].sort((a, b) => compareVersions(b.version, a.version));
  const newer = sorted.filter((release) => compareVersions(release.version, currentVersion) > 0);
  const securityReleases = newer.filter((release) => isSecurityRelease(release.notes)).map(versionOnly);
  const actionReleases = newer
    .filter((release) => isUpgradeRelease(release.notes))
    .reverse()
    .map(versionOnly);

  return {
    currentVersion,
    latestRelease: sorted[0] ?? null,
    updateAvailable: newer.length > 0,
    securityUpdate: securityReleases.length > 0,
    securityReleases,
    actionRequired: actionReleases.length > 0,
    actionReleases,
  };
}
