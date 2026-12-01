import { describe, it, expect } from 'vitest';
import { compareVersions, isSecurityRelease, summarizeReleases, type ReleaseInfo } from '../shared/utils/releases';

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
