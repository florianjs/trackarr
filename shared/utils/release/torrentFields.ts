export const MAX_TORRENT_BYTES = 5 * 1024 * 1024;
const utf8 = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });

function check(valid: unknown): asserts valid {
  if (!valid) throw new Error('Invalid v1 torrent');
}

// A seed import needs strict validation before decoding untrusted input.
// Stored torrents were already encoded at upload. Skip nested keys and
// values by length so downloads don't allocate an object for every file.
export function readTorrentFields(bytes: Uint8Array, mode: 'seed' | 'stored') {
  const strict = mode === 'seed';
  check(bytes[0] === 100 && (!strict || bytes.length <= MAX_TORRENT_BYTES));
  const fields = new Map<string, Uint8Array>();
  let pos = 0;
  let values = 0;

  function number(end: number, skipValue = false) {
    const start = pos;
    let n = 0;
    while (bytes[pos] !== end) {
      const c = bytes[pos++]!;
      check(c >= 48 && c <= 57);
      if (!skipValue) {
        check(pos - start <= 16);
        n = n * 10 + (c - 48);
      }
    }
    check(pos > start && Number.isSafeInteger(n));
    pos++;
    return n;
  }

  function skipString() {
    const length = number(58);
    const start = pos;
    pos += length;
    check(pos <= bytes.length);
    return start;
  }

  function read(depth: number) {
    if (strict) check(depth < 32 && ++values <= 200_000);
    else check(depth < 512);
    const type = bytes[pos];
    if (type === 100 || type === 108) { // dictionary or list
      pos++;
      const keys = type === 100 && (strict || !depth) ? new Set<string>() : null;
      while (bytes[pos] !== 101) {
        let key = '';
        if (type === 100) {
          const start = skipString();
          if (keys) {
            key = utf8.decode(bytes.subarray(start, pos));
            check(key !== '__proto__' && !keys.has(key));
            keys.add(key);
          }
        }
        const start = pos;
        read(depth + 1);
        if (!depth && (!strict || key === 'info')) {
          fields.set(key, bytes.subarray(start, pos));
        }
      }
      pos++;
    } else if (type === 105) {
      pos++;
      if (bytes[pos] === 45) pos++;
      // Stored extension fields may have integers wider than a JS number.
      number(101, !strict);
    } else skipString();
  }

  read(0);
  check(fields.get('info')?.[0] === 100 && pos === bytes.length);
  return fields;
}
