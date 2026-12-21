import { describe, it, expect, vi } from 'vitest';
import { personalizeAnnounce, trackerBackupUrls } from '../server/utils/announce';

const str = (value: unknown) => (value as Buffer).toString();
const tiers = (decoded: Record<string, unknown>) =>
  (decoded['announce-list'] as Buffer[][]).map((tier) => tier.map(str));

describe('trackerBackupUrls', () => {
  it('ignores personal URLs, ambiguous hosts and fragments without logging them', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      expect(trackerBackupUrls([
        'https://member:secret@replica/a', 'https://replica/a#secret', 'https://replica/a?PassKey=secret',
        'https:///secret', 'http:secret', 'https://replica\\secret/a', 'https://replica/a?%70asskey=secret',
        'https://REPLICA:443/announce', 'https://replica/announce',
      ].join(','))).toEqual(['https://replica/announce']);
      expect(warn).toHaveBeenCalled();
      expect(JSON.stringify(warn.mock.calls)).not.toContain('secret');
    } finally { warn.mockRestore(); }
  });

  it('parses a comma separated list', () => {
    expect(trackerBackupUrls(undefined)).toEqual([]);
    expect(trackerBackupUrls(' https://a/announce, ,https://b/announce ')).toEqual([
      'https://a/announce',
      'https://b/announce',
    ]);
  });

  it('skips malformed entries instead of failing downloads', () => {
    expect(trackerBackupUrls('tracker2.example.com/announce,https://ok/announce,ftp://x/a')).toEqual([
      'https://ok/announce',
    ]);
  });
});

describe('personalizeAnnounce', () => {
  it('never promotes an imported tier or downgrades a secure primary to HTTP', () => {
    const decoded = { 'announce-list': [['https://partner/a?passkey=old']] };
    personalizeAnnounce(decoded,'https://a/announce',trackerBackupUrls(
      'https://a/announce,http://b/announce,https://c/announce'
    ),'fresh');
    expect(tiers(decoded)).toEqual([['https://a/announce?passkey=fresh'],['https://c/announce?passkey=fresh']]);
  });

  it('keeps an old export unchanged after enabling or retiring a backup', () => {
    function file(backups: string) {
      const decoded: Record<string, unknown> = {};
      personalizeAnnounce(decoded, 'http://a/announce', trackerBackupUrls(backups), 'pk');
      return decoded;
    }
    const original = file('');
    const replicated = file('http://b/announce');
    const retired = file('');
    expect(original['announce-list']).toBeUndefined();
    expect(retired).toEqual(original);
    expect(tiers(replicated)).toEqual([['http://a/announce?passkey=pk'], ['http://b/announce?passkey=pk']]);
  });

  it('sets the primary announce with the passkey', () => {
    const decoded: Record<string, unknown> = { announce: Buffer.from('http://old/announce') };
    personalizeAnnounce(decoded, 'https://t1/announce', [], 'pk1');
    expect(str(decoded.announce)).toBe('https://t1/announce?passkey=pk1');
    expect(decoded['announce-list']).toBeUndefined();
  });

  it('replaces an existing announce-list with our tracker only', () => {
    const decoded: Record<string, unknown> = {
      'announce-list': [[Buffer.from('http://public/announce')]],
    };
    personalizeAnnounce(decoded, 'https://t1/announce', [], 'pk1');
    expect(tiers(decoded)).toEqual([['https://t1/announce?passkey=pk1']]);
  });

  it('adds one fallback tier per backup node', () => {
    const decoded: Record<string, unknown> = {};
    personalizeAnnounce(
      decoded,
      'https://t1/announce',
      ['https://t2/announce', 'https://t3/announce?x=1'],
      'pk1'
    );
    expect(tiers(decoded)).toEqual([
      ['https://t1/announce?passkey=pk1'],
      ['https://t2/announce?passkey=pk1'],
      ['https://t3/announce?x=1&passkey=pk1'],
    ]);
  });
});
