import bencode from 'bencode';
import { readTorrentFields } from '../../shared/utils/release/torrentFields';
import { personalizeAnnounce } from './announce';

const start = Buffer.from('d');
const end = Buffer.from('e');

/** Keep the exact info bytes clients hash, including on legacy downloads (#49). */
export function personalizeTorrent(
  data: Buffer,
  primaryUrl: string,
  backupUrls: string[],
  passkey: string,
  importing = false
): Buffer {
  const fields = readTorrentFields(data, 'stored');
  // Imports must discard web seeds, third-party URLs and all other metadata.
  if (importing) {
    const info = fields.get('info')!;
    fields.clear();
    fields.set('info', info);
  }

  const announce: Record<string, unknown> = {};
  if (fields.has('announce-list')) announce['announce-list'] = [];
  personalizeAnnounce(announce, primaryUrl, backupUrls, passkey);
  for (const [key, value] of Object.entries(announce)) {
    fields.set(key, bencode.encode(value));
  }

  // Sort the raw UTF-8 bytes, excluding the bencoded length prefix.
  const entries = Array.from(fields, ([key, value]) => ({ key: Buffer.from(key), value }));
  entries.sort((a, b) => Buffer.compare(a.key, b.key));
  const chunks: Uint8Array[] = [start];
  for (const { key, value } of entries) {
    chunks.push(bencode.encode(key), value);
  }
  chunks.push(end);
  return Buffer.concat(chunks);
}
