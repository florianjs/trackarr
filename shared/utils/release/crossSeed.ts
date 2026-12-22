import bencode from 'bencode';
import { sha1 } from '@noble/hashes/legacy.js';
import { sha256 } from '@noble/hashes/sha2.js';
import { toHex } from './torrent';
import { MAX_TORRENT_BYTES, readTorrentFields } from './torrentFields';

export type SeedMode = 'cross-seed' | 'rescue' | 'migrate';
export { MAX_TORRENT_BYTES };
const utf8 = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });

function check(valid: unknown): asserts valid {
  if (!valid) throw new Error('Invalid v1 torrent');
}

function component(value: Uint8Array) {
  check(value instanceof Uint8Array);
  const name = utf8.decode(value);
  check(name && name !== '.' && name !== '..' && !/[\x00-\x1f/\\]/.test(name));
  return name;
}

type Dict = Record<string, any>;

// Only fields that describe the data on disk. Keep file order, empty files,
// padding and piece boundaries, even across files.
function layout(info: Dict) {
  check(!('meta version' in info) && !('file tree' in info));
  const name = component(info.name);
  if ('name.utf-8' in info) check(component(info['name.utf-8']) === name);
  check(!('symlink path' in info));
  const length = info['piece length'];
  check(Number.isSafeInteger(length) && length > 0);
  check(info.pieces instanceof Uint8Array);
  const fields: Dict = { name: info.name, 'piece length': length, pieces: info.pieces };
  let size = 0;
  let largestFile = name;
  let largestSize = 0;
  function fileFields(file: Dict) {
    check(Number.isSafeInteger(file.length) && file.length >= 0);
    check(!('symlink path' in file));
    size += file.length;
    const out: Dict = { length: file.length };
    if ('attr' in file) {
      check(file.attr instanceof Uint8Array && /^[phx]*$/.test(utf8.decode(file.attr)));
      out.attr = file.attr;
    }
    return out;
  }
  if ('files' in info) {
    check(!('length' in info) && Array.isArray(info.files));
    const paths = new Set<string>();
    fields.files = info.files.map((file: Dict) => {
      check(Array.isArray(file.path) && file.path.length);
      const path = file.path.map(component).join('/');
      check(!paths.has(path));
      paths.add(path);
      if (file.length > largestSize) {
        largestSize = file.length;
        largestFile = component(file.path.at(-1));
      }
      if ('path.utf-8' in file) {
        check(Array.isArray(file['path.utf-8']) && file['path.utf-8'].map(component).join('/') === path);
      }
      return { ...fileFields(file), path: file.path };
    });
  } else Object.assign(fields, fileFields(info));
  check(size > 0 && Number.isSafeInteger(size) && info.pieces.length === Math.ceil(size / length) * 20);
  return { fields, name, size, largestFile, fileCount: Array.isArray(info.files) ? info.files.length : 1, fingerprint: toHex(sha256(bencode.encode(fields))) };
}

// Regular uploads can include formats this tool cannot safely cross-seed.
export function seedFingerprint(info: Dict): string | null {
  try { return layout(info).fingerprint; } catch { return null; }
}

// Distinguish a refused source tag in local reports without returning its value.
export class UnsafeSourceError extends Error {
  constructor() { super('Cannot preserve private info'); }
}

export function prepareSeed(bytes: Uint8Array, mode: SeedMode, source: string) {
  const raw = readTorrentFields(bytes, 'seed').get('info')!;
  const info: Dict = bencode.decode(raw);
  const { fields, name, size, largestFile, fileCount, fingerprint } = layout(info);
  const original = toHex(sha1(raw));
  let target: Dict;
  if (mode !== 'cross-seed') {
    // Preserve the dictionary verbatim or refuse. Do not copy arbitrary
    // extension fields (private URLs, notes, tracker-specific credentials).
    const keys = new Set([...Object.keys(fields), 'private', 'source', 'name.utf-8', 'md5sum']);
    const safeSource = !('source' in info) || (info.source instanceof Uint8Array &&
      !/[a-f0-9]{32}/i.test(utf8.decode(info.source)) &&
      /^[^\x00-\x1f/?#@=&]{1,160}$/.test(utf8.decode(info.source)));
    const safeChecksum = (file: Dict) => !('md5sum' in file) ||
      (file.md5sum instanceof Uint8Array && /^[a-f0-9]{32}$/i.test(utf8.decode(file.md5sum)));
    const safeFile = (file: Dict) => Object.keys(file).every(k =>
      ['length', 'path', 'path.utf-8', 'attr', 'md5sum'].includes(k)) &&
      safeChecksum(file);
    const encoded = bencode.encode(info);
    if (!safeSource) throw new UnsafeSourceError();
    if (info.private !== 1 || !Object.keys(info).every(k => keys.has(k)) ||
        !safeChecksum(info) ||
        (info.files && !info.files.every(safeFile)) ||
        encoded.length !== raw.length || !encoded.every((v, i) => v === raw[i])) {
      throw new Error('Cannot preserve private info');
    }
    target = info;
  } else {
    check(source);
    target = { ...fields, private: 1, source };
  }
  // No announce, web seeds, nodes, comment, creator or other outer keys
  // leave the client. The download endpoint adds only our own announce URLs.
  const torrent = bencode.encode({ info: target });
  check(torrent.length <= MAX_TORRENT_BYTES);
  return { name, size, largestFile, fileCount, original, fingerprint, hash: toHex(sha1(bencode.encode(target))), torrent };
}

export type SeedPreview = Omit<ReturnType<typeof prepareSeed>, 'torrent'>;
export interface SeedMatch { hash: string; fingerprint: string | null; approved: boolean }

export function findSeedMatch(item: SeedPreview, mode: SeedMode, matches: SeedMatch[]) {
  const exact = matches.find(m => m.hash === item.hash);
  if (mode === 'migrate') {
    // Never turn a withheld exact listing into permission to use another swarm.
    return exact ?? matches.find(m => m.fingerprint === item.fingerprint);
  }
  if (mode === 'rescue' || (exact && exact.hash !== item.original)) return exact;
  // A client cannot add a second torrent with its current info hash.
  return matches.find(m => m.fingerprint === item.fingerprint && m.hash !== item.original);
}
