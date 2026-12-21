import { describe, expect, it } from 'vitest';
import { hintKey } from '../app/utils/featureHints';

describe('feature hints', () => {
  const member = { id: 'alice', isAdmin: false };
  const admin = { ...member, isAdmin: true };
  it('only offers administration to an administrator outside demo mode', () => {
    expect(hintKey('federation', member, false)).toBeNull();
    expect(hintKey('federation', admin, false)).toBeTruthy();
    expect(hintKey('federation', admin, true)).toBeNull();
  });
  it('waits for branding and login before offering downloads', () => {
    expect(hintKey('importedDownload', member)).toBeNull();
    expect(hintKey('importedDownload', null, false)).toBeNull();
    expect(hintKey('importedDownload', member, true)).toBeNull();
  });
  it('separates dismissals by account and feature, including after a role change', () => {
    const id = hintKey('importedDownload', member, false);
    expect(id).toBe('trackarr:hint:alice:importedDownload:v1');
    expect(id).toBe(hintKey('importedDownload', admin, false));
    expect(id).not.toBe(hintKey('federation', admin, false));
    expect(id).not.toBe(hintKey('importedDownload', { id: 'bob' }, false));
  });
});
