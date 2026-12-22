import { MAX_BATCH_BYTES } from '../federationLimits';

export const MAX_TORRENT_BYTES = MAX_BATCH_BYTES;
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
  // The root dictionary is already open and counts as the first value.
  let pos = 1;
  let values = 1;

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

  function readKey(keys: Set<string>) {
    const start = skipString();
    const key = utf8.decode(bytes.subarray(start, pos));
    check(key !== '__proto__' && !keys.has(key));
    keys.add(key);
    return key;
  }

  // Stored extensions can nest deeper than the seed import limit. Track open
  // containers explicitly and only allocate nested key sets for seed validation.
  const containers = [0]; // Index zero marks the start of a root field.
  const nestedKeys: Set<string>[] = [];
  function skipValue() {
    let depth = 0;
    do {
      if (depth && bytes[pos] === 101) { // end of a list or dictionary
        pos++;
        depth--;
        continue;
      }
      if (containers[depth] === 100) {
        if (strict) readKey(nestedKeys[depth]!);
        else skipString();
      }

      if (strict) check(depth + 1 < 32 && ++values <= 200_000);
      const type = bytes[pos];
      if (type === 100 || type === 108) {
        pos++;
        containers[++depth] = type;
        if (strict && type === 100) nestedKeys[depth] = new Set();
      } else if (type === 105) {
        pos++;
        if (bytes[pos] === 45) pos++;
        // Stored extension fields may have integers wider than a JS number.
        number(101, !strict);
      } else skipString();
    } while (depth);
  }

  const keys = new Set<string>();
  while (bytes[pos] !== 101) {
    const key = readKey(keys);
    const start = pos;
    skipValue();
    if (!strict || key === 'info') fields.set(key, bytes.subarray(start, pos));
  }
  check(fields.get('info')?.[0] === 100 && pos + 1 === bytes.length);
  return fields;
}
