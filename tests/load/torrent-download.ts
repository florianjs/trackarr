// Local CPU comparison. No database or running Trackarr instance required.
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import bencode from 'bencode';
import { personalizeAnnounce } from '../../server/utils/announce';
import { personalizeTorrent } from '../../server/utils/torrentDownload';

const primary = 'https://tracker.example/announce';
const passkey = 'a'.repeat(32);
const size = 1024 ** 3;

function fixture(count: number, pieceLength: number) {
  const layout = count === 1 ? { length: size } : {
    files: Array.from({ length: count }, (_, i) => ({
      length: size / count, path: ['data', 'file-' + i + '.bin'],
    })),
  };
  return Buffer.from(bencode.encode({
    'created by': 'Trackarr', 'creation date': 1767225600,
    info: {
      ...layout, name: 'Benchmark', private: 1, 'piece length': pieceLength,
      pieces: randomBytes(20 * Math.ceil(size / pieceLength)),
    },
  }));
}

function measure(run: () => Uint8Array) {
  let iterations = 0;
  const start = performance.now();
  do {
    run();
    iterations++;
  } while (performance.now() - start < 100);
  return (performance.now() - start) / iterations;
}

console.log(process.version, process.platform, process.arch);
for (const [files, pieceLength] of [[1, 1048576], [1, 16384], [1024, 1048576], [8192, 1048576]] as const) {
  const data = fixture(files, pieceLength);
  const previous = () => {
    const decoded = bencode.decode(data);
    personalizeAnnounce(decoded, primary, [], passkey);
    return bencode.encode(decoded);
  };
  const current = () => personalizeTorrent(data, primary, [], passkey);
  assert.ok(current().equals(previous()));
  const before: number[] = [];
  const after: number[] = [];
  for (let i = 0; i < 6; i++) {
    if (i % 2) after.push(measure(current));
    before.push(measure(previous));
    if (!(i % 2)) after.push(measure(current));
  }
  // Discard warm-up and compare medians of five batches.
  const median = (a: number[]) => a.slice(1).sort((a, b) => a - b)[2]!;
  const oldMs = median(before);
  const newMs = median(after);
  console.log({ files, pieceLength, bytes: data.length, oldMs: oldMs.toFixed(4),
    newMs: newMs.toFixed(4), speedup: (oldMs / newMs).toFixed(2) });
}
