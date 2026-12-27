import { createHash } from 'node:crypto';
import bencode from 'bencode';
import { readTorrentFields } from '../../shared/utils/release/torrentFields';
import { mediaCost, type MediaFile, type PlayerSettings } from '../../shared/utils/mediaPlayer';
import { readOptionalSecret } from '../utils/secrets';

const playable = /\.(mp4|m4v|mkv|webm|mov|avi|mpe?g|ts|m2ts|mts|flv|wmv|vob|ogv|3gp|mxf|asf|divx|rmvb?|f4v|mp3|m4a|flac|ogg|opus|aac|wav|wma|ac3|eac3|dts|aiff?|ape|alac|mka|weba)$/i;
export interface SourceFile extends MediaFile { offset: number }

export function readSource(data: Buffer, hash: string) {
  const raw = readTorrentFields(data, 'stored').get('info')!;
  if (createHash('sha1').update(raw).digest('hex') !== hash) throw new Error('Invalid torrent');
  const info = bencode.decode(raw);
  const length: number = info['piece length'];
  const files: SourceFile[] = [];
  const subtitles: SourceFile[] = [];
  let total = 0;
  for (const entry of info.files ?? [{ path: [info.name], length: info.length }]) {
    const name = entry.path.map((part: Uint8Array) => Buffer.from(part).toString()).join('/');
    const size = entry.length;
    if (!Number.isSafeInteger(size) || size < 0) throw new Error('Invalid file size');
    if (size && playable.test(name)) files.push({ name, size, offset: total, index: files.length });
    if (size && size <= 4 * 1024 * 1024 && /\.(srt|vtt|ass|ssa)$/i.test(name)) {
      subtitles.push({ name, size, offset: total, index: subtitles.length });
    }
    total += size;
  }
  if (!Number.isSafeInteger(total) || !Number.isInteger(length) || length < 1 || length > 16 * 1024 ** 2
    || !(info.pieces instanceof Uint8Array) || info.pieces.length !== Math.ceil(total / length) * 20) {
    throw new Error('Invalid piece table');
  }
  return { files, subtitles, hash, length, total, hashes: Buffer.from(info.pieces) };
}

export type Source = ReturnType<typeof readSource>;

// A single playback can seek, change audio tracks and retry HTTP ranges.
// Count each verified piece at most once and only its overlap with this file.
export class PlaybackMeter {
  private seen = new Set<number>();
  private bytes = 0;
  private queue = Promise.resolve();

  constructor(private policy: PlayerSettings, private file: SourceFile, private length: number,
    private debit: (bytes: number) => Promise<void>) {}

  record(index: number) {
    return this.queue = this.queue.then(async () => {
      if (!this.policy.percent || this.seen.has(index) || this.bytes === this.file.size) return;
      const start = index * this.length;
      const overlap = Math.min(start + this.length, this.file.offset + this.file.size) - Math.max(start, this.file.offset);
      if (overlap <= 0) return;
      const next = this.policy.billing === 'file' ? this.file.size : this.bytes + overlap;
      const cost = mediaCost(next, this.policy.percent) - mediaCost(this.bytes, this.policy.percent);
      if (cost) await this.debit(cost);
      this.bytes = next;
      this.seen.add(index);
    });
  }
}

export function byteRange(header: string | undefined, size: number) {
  if (!header) return { start: 0, end: size - 1 };
  const m = /^bytes=(\d*)-(\d*)$/.exec(header);
  if (!m || (!m[1] && !m[2])) return null;
  const start = m[1] ? Number(m[1]) : Math.max(0, size - Number(m[2]));
  const end = m[1] && m[2] ? Math.min(Number(m[2]), size - 1) : size - 1;
  return start <= end ? { start, end } : null;
}

async function* fromTracker(source: Source, first: number, last: number, signal: AbortSignal) {
  const token = readOptionalSecret('TRACKER_INTERNAL_TOKEN');
  if (!token) throw new Error('Tracker unavailable');
  const base = process.env.TRACKER_INTERNAL_URL || 'http://localhost:8090';
  const params = new URLSearchParams({
    first: String(first), last: String(last), length: String(source.length), total: String(source.total),
  });
  const response = await fetch(`${base}/internal/media/${source.hash}?${params}`, {
    headers: { Authorization: `Bearer ${token}` }, signal, redirect: 'error',
  });
  if (!response.ok || !response.body) {
    await response.body?.cancel();
    throw new Error('No seed available');
  }
  let index = first;
  let filled = 0;
  const allocate = () => Buffer.allocUnsafe(Math.min(source.length, source.total - index * source.length));
  let piece = allocate();
  for await (const chunk of response.body) {
    let pos = 0;
    while (pos < chunk.length) {
      const n = Math.min(piece.length - filled, chunk.length - pos);
      piece.set(chunk.subarray(pos, pos + n), filled);
      pos += n;
      filled += n;
      if (filled === piece.length) {
        const expected = source.hashes.subarray(index * 20, index * 20 + 20);
        if (!createHash('sha1').update(piece).digest().equals(expected)) throw new Error('Corrupt piece');
        yield piece;
        if (++index > last) return;
        piece = allocate();
        filled = 0;
      }
    }
  }
  throw new Error('Incomplete transfer');
}

export type ReadMeter = Pick<PlaybackMeter, 'record'>;

// Small per-viewer cache for probes, MP4 tail reads and nearby seeks.
export class PieceReader {
  private cache = new Map<number, Buffer>();
  constructor(private source: Source) {}

  get pieceLength() {
    return this.source.length;
  }

  async *read(file: SourceFile, start: number, end: number, signal: AbortSignal, meter?: ReadMeter) {
    const { length } = this.source;
    const first = Math.floor((file.offset + start) / length);
    const last = Math.floor((file.offset + end) / length);
    let next = first;
    let failures = 0;
    const slice = (piece: Buffer, i: number) => piece.subarray(
      Math.max(0, file.offset + start - i * length), file.offset + end + 1 - i * length);
    while (next <= last) {
      signal.throwIfAborted();
      const cached = this.cache.get(next);
      if (cached) {
        await meter?.record(next);
        yield slice(cached, next++);
        continue;
      }
      const stream = fromTracker(this.source, next, last, signal);
      try {
        while (next <= last) {
          const result = await stream.next().catch(() => null);
          if (!result || result.done) {
            if (++failures >= 3) throw new Error('Peer transfer failed');
            break;
          }
          signal.throwIfAborted();
          const piece = result.value;
          this.cache.set(next, piece);
          if (this.cache.size > Math.min(256, Math.floor(16 * 1024 ** 2 / length))) {
            this.cache.delete(this.cache.keys().next().value!);
          }
          await meter?.record(next);
          yield slice(piece, next++);
        }
      } finally {
        await stream.return(undefined);
      }
    }
  }
}
