import { describe, it, expect } from 'vitest';
import {
  compareVersions,
  isSecurityRelease,
  isUpgradeRelease,
  missedReleases,
  summarizeReleases,
  upgradeNotes,
  type ReleaseInfo,
} from '../shared/utils/releases';

const release = (version: string, notes = '## What changed\n- things'): ReleaseInfo => ({
  version,
  name: `Release ${version}`,
  publishedAt: '2026-12-01T00:00:00Z',
  url: `https://example.org/releases/${version}`,
  notes,
});

const SECURITY_NOTES = '## Security\n- A crafted query string could freeze the site\n\n## Fixes\n- typo';

describe('version comparison', () => {
  it('orders versions by number, not by text', () => {
    expect(compareVersions('1.10.0', '1.9.3')).toBe(1);
    expect(compareVersions('1.4.0', '1.4.1')).toBe(-1);
    expect(compareVersions('v2.0.0', '2.0.0')).toBe(0);
    expect(compareVersions('1.4', '1.4.0')).toBe(0);
  });
});

describe('security releases', () => {
  it('are the ones whose notes have a Security heading', () => {
    expect(isSecurityRelease(SECURITY_NOTES)).toBe(true);
    expect(isSecurityRelease('### 🔒 Security fixes\n- x')).toBe(true);
    expect(isSecurityRelease('# security update\n- x')).toBe(true);
  });

  it('are not the ones that merely mention security', () => {
    expect(isSecurityRelease('## Features\n- New Security tab in the admin panel')).toBe(false);
    expect(isSecurityRelease('## What changed\n- docs: security page')).toBe(false);
    expect(isSecurityRelease('Security is important to us.')).toBe(false);
    expect(isSecurityRelease('## Insecurity\n- x')).toBe(false);
    expect(isSecurityRelease('')).toBe(false);
    expect(isSecurityRelease(null)).toBe(false);
  });
});

describe('what an instance is missing', () => {
  it('reports nothing when it runs the latest release', () => {
    const status = summarizeReleases('1.4.1', [release('v1.4.1', SECURITY_NOTES), release('v1.4.0')]);
    expect(status.updateAvailable).toBe(false);
    expect(status.securityUpdate).toBe(false);
    expect(status.latestRelease?.version).toBe('v1.4.1');
  });

  it('reports an ordinary update without alarm', () => {
    const status = summarizeReleases('1.4.0', [release('v1.5.0'), release('v1.4.0')]);
    expect(status.updateAvailable).toBe(true);
    expect(status.securityUpdate).toBe(false);
    expect(status.securityReleases).toEqual([]);
  });

  it('reports a security release even when a later ordinary one hides it', () => {
    // On 1.4.0: 1.4.1 fixed a vulnerability, 1.5.0 is the latest
    const status = summarizeReleases('1.4.0', [release('v1.4.0'), release('v1.5.0'), release('v1.4.1', SECURITY_NOTES)]);
    expect(status.latestRelease?.version).toBe('v1.5.0');
    expect(status.securityUpdate).toBe(true);
    expect(status.securityReleases.map((r) => r.version)).toEqual(['v1.4.1']);
  });

  it('forgets security releases that are already installed', () => {
    const status = summarizeReleases('1.4.1', [release('v1.5.0'), release('v1.4.1', SECURITY_NOTES)]);
    expect(status.updateAvailable).toBe(true);
    expect(status.securityUpdate).toBe(false);
  });

  it('copes with no release known (GitHub unreachable, or checks turned off)', () => {
    const status = summarizeReleases('1.4.0', []);
    expect(status).toMatchObject({ latestRelease: null, updateAvailable: false, securityUpdate: false });
  });
});

const UPGRADE_NOTES = [
  '## What changed',
  '- tiptap 3.35',
  '',
  '## Upgrade notes',
  'Every user is logged out once.',
  '',
  '### Custom deployments',
  'Rename `NUXT_SESSION_PASSWORD` to `NUXT_APP_SECRET`.',
  '',
  '## Fixes',
  '- typo',
].join('\n');

describe('releases that need a manual step', () => {
  it('are the ones whose notes have an upgrade heading', () => {
    expect(isUpgradeRelease(UPGRADE_NOTES)).toBe(true);
    expect(isUpgradeRelease('### ⚠️ Breaking changes\n- x')).toBe(true);
    expect(isUpgradeRelease('## Migration\nRun the script')).toBe(true);
    expect(isUpgradeRelease('## Action required\n- x')).toBe(true);
    expect(isUpgradeRelease('## Upgrading from 1.5.x\n- x')).toBe(true);
  });

  it('are not the ones that merely mention an upgrade', () => {
    expect(isUpgradeRelease('## Features\n- Upgrade assistant for torrents')).toBe(false);
    expect(isUpgradeRelease('We upgraded tiptap.')).toBe(false);
    expect(isUpgradeRelease('## Upgraded dependencies\n- x')).toBe(false);
    expect(isUpgradeRelease('```md\n## Upgrade notes\n```')).toBe(false);
    expect(isUpgradeRelease('')).toBe(false);
    expect(isUpgradeRelease(null)).toBe(false);
  });

  it('extracts the upgrade section with its subsections, up to the next section', () => {
    expect(upgradeNotes(UPGRADE_NOTES)).toBe(
      [
        '## Upgrade notes',
        'Every user is logged out once.',
        '',
        '### Custom deployments',
        'Rename `NUXT_SESSION_PASSWORD` to `NUXT_APP_SECRET`.',
      ].join('\n')
    );
  });

  it('joins several upgrade sections and keeps a code block whole', () => {
    const notes = '## Breaking changes\n- a\n\n## Fixes\n- b\n\n## Migration\n```sh\n# not a heading\nsudo ./scripts/install.sh\n```\n## Other\n- c';
    expect(upgradeNotes(notes)).toBe(
      '## Breaking changes\n- a\n\n## Migration\n```sh\n# not a heading\nsudo ./scripts/install.sh\n```'
    );
  });

  it('lists the missed releases oldest first, flagged', () => {
    const missed = missedReleases('1.5.0', [
      release('v1.7.0'),
      release('v1.5.0'),
      release('v1.6.0', UPGRADE_NOTES),
      release('v1.6.1', SECURITY_NOTES),
    ]);
    expect(missed.map((r) => [r.version, r.actionRequired, r.security])).toEqual([
      ['v1.6.0', true, false],
      ['v1.6.1', false, true],
      ['v1.7.0', false, false],
    ]);
    expect(missed[0]!.upgradeNotes).toContain('NUXT_APP_SECRET');
    expect(missed[1]!.upgradeNotes).toBe('');
    // The rest of the notes, without the upgrade section
    expect(missed[0]!.otherNotes).toBe('## What changed\n- tiptap 3.35\n\n## Fixes\n- typo');
    expect(missed[1]!.otherNotes).toBe(SECURITY_NOTES);
  });

  it('flags the status, oldest action first, and forgets installed ones', () => {
    const releases = [release('v1.6.0', UPGRADE_NOTES), release('v1.7.0', '## Breaking changes\n- x'), release('v1.5.0')];
    const status = summarizeReleases('1.5.0', releases);
    expect(status.actionRequired).toBe(true);
    expect(status.actionReleases.map((r) => r.version)).toEqual(['v1.6.0', 'v1.7.0']);
    expect(summarizeReleases('1.7.0', releases).actionRequired).toBe(false);
  });
});
