import { describe, expect, it } from 'vitest';
import bencode from 'bencode';
import { personalizeAnnounce } from '../../server/utils/announce';
import { personalizeTorrent } from '../../server/utils/torrentDownload';
import { normalizeTorrent } from '../../server/utils/torrentFile';

const primary = 'https://tracker.example/announce?x=1';
const backup = 'https://backup.example/announce';
const old = 'https://old.example/announce?passkey=old-key';
const info = {
  name: 'Été', files: [{ path: ['data', 'file.bin'], length: 1 }],
  'piece length': 16384, pieces: Buffer.alloc(20, 0xff), private: 1,
};
const legacy = Buffer.from(bencode.encode({
  announce: old, 'announce-list': [[old]], 'url-list': ['https://seed.example/'],
  'httpseeds': ['https://seed.example/'], comment: '4:infoe8:announce', info,
  'a-extension': { 'announce-list': [1, -3] }, 'announce-extra': 'keep',
}));

describe('torrent downloads', () => {
  it.each([
    { importing: false, backups: [] },
    { importing: false, backups: [backup] },
    { importing: true, backups: [] },
    { importing: true, backups: [backup] },
  ])('matches legacy output including URL tiers and import filtering %j', ({ importing, backups }) => {
    const expected = importing ? { info } : bencode.decode(legacy);
    personalizeAnnounce(expected, primary, backups, 'key +');
    const result = personalizeTorrent(legacy, primary, backups, 'key +', importing);
    expect(result.equals(bencode.encode(expected))).toBe(true);
    expect(result.includes('old-key')).toBe(false);
    expect(result.includes('seed.example')).toBe(!importing);
  });

  it('keeps normalized data separate from each personalized response', () => {
    const { data } = normalizeTorrent(legacy);
    const original = Buffer.from(data);
    const first = personalizeTorrent(data, primary, [backup], 'key-one');
    const second = personalizeTorrent(data, primary, [], 'key-two');
    expect(first.includes('key-one')).toBe(true);
    expect(first.includes('key-two')).toBe(false);
    expect(second.includes('key-one')).toBe(false);
    expect(second.includes('key-two')).toBe(true);
    expect(bencode.decode(second)['announce-list']).toBeUndefined();
    expect(data.equals(original)).toBe(true);
  });

  it('copies the exact info bytes even when re-encoding would reorder keys', () => {
    const raw = Buffer.from('d4:name1:x6:lengthi1e7:privatei1ee');
    const data = Buffer.concat([Buffer.from('d4:info'), raw, Buffer.from('e')]);
    for (const importing of [true, false]) {
      const file = personalizeTorrent(data, primary, [], 'key', importing);
      expect(file.includes(raw)).toBe(true);
    }
  });

  it('passes through large integers in stored extensions without rounding', () => {
    const data = Buffer.from('d4:infode5:stampi9223372036854775807ee');
    expect(personalizeTorrent(data, primary, [], 'key').includes('5:stampi9223372036854775807e')).toBe(true);
  });

  it.each(['de', 'd4:infoi1ee', 'd4:infode4:infodee', 'd4:infode', 'd4:infodeejunk',
    'd4:infod1:x100:yee', 'd4:infod1:xi-ee', 'd4:infod1:x' + 'l'.repeat(1000)])(
    'rejects malformed or ambiguous metadata %#', data => {
      expect(() => personalizeTorrent(Buffer.from(data), primary, [], 'key')).toThrow();
    });
});
