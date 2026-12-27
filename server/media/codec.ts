import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { createServer, type ServerResponse } from 'node:http';
import { pipeline } from 'node:stream/promises';
import { once } from 'node:events';
import type { Readable } from 'node:stream';
import { byteRange, type PieceReader, type ReadMeter, type SourceFile } from './source';
import type { MediaTrack } from '../../shared/utils/mediaPlayer';

export async function serveBytes(res: ServerResponse, range: string | undefined, reader: PieceReader,
  file: SourceFile, signal: AbortSignal, meter?: ReadMeter, head = false) {
  const part = byteRange(range, file.size);
  res.setHeader('Accept-Ranges', 'bytes');
  if (!part) {
    res.writeHead(416, { 'Content-Range': `bytes */${file.size}` }).end();
    return;
  }
  const { start, end } = part;
  if (range) {
    res.statusCode = 206;
    res.setHeader('Content-Range', `bytes ${start}-${end}/${file.size}`);
  }
  res.setHeader('Content-Length', end - start + 1);
  if (head) return void res.end();
  const closed = new AbortController();
  res.once('close', () => closed.abort());
  const stop = AbortSignal.any([signal, closed.signal]);
  await pipeline(reader.read(file, start, end, stop, meter), res, { signal: stop });
}

// Give FFmpeg seekable, verified input (including MP4 metadata at EOF).
// Bind only on loopback with an unguessable path, never a user URL or path.
// Exclude playlists, concat, external files and network demuxers.
const input = ['-v', 'error', '-max_alloc', '134217728', '-protocol_whitelist', 'http,tcp', '-format_whitelist',
  'mov,matroska,webm,avi,asf,mpeg,mpegts,flv,ogg,mp3,flac,wav,aac,ac3,eac3,dts,aiff,ape,mxf,rm',
  '-probesize', '4194304', '-analyzeduration', '5000000'];
const env = { PATH: process.env.PATH };

export async function withSource<T>(reader: PieceReader, file: SourceFile, signal: AbortSignal,
  run: (url: string) => Promise<T>, meter?: ReadMeter) {
  const path = '/' + randomUUID();
  let requests = 0;
  let probeBytes = 0;
  const budget = meter ?? {
    async record() {
      probeBytes += reader.pieceLength;
      if (probeBytes > 48 * 1024 ** 2) throw new Error('Probe read limit');
    },
  };
  const server = createServer((req, res) => {
    if (req.url !== path || req.method !== 'GET' || ++requests > 128 || signal.aborted) {
      res.writeHead(404).end();
      return;
    }
    serveBytes(res, req.headers.range, reader, file, signal, budget).catch(() => res.destroy());
  });
  try {
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    const address = server.address();
    if (!address || typeof address === 'string') throw new Error('Cannot open media source');
    return await run(`http://127.0.0.1:${address.port}${path}`);
  } finally {
    server.close();
    server.closeAllConnections();
  }
}

interface Stream {
  index: number;
  codec_name: string;
  codec_type: string;
  tags?: { language?: string; title?: string };
  disposition?: { attached_pic?: number };
}

export async function probe(url: string, file: SourceFile, signal: AbortSignal) {
  const proc = spawn('ffprobe', [...input, '-show_entries',
    'format=duration:stream=index,codec_type,codec_name:stream_tags=language,title:stream_disposition=attached_pic',
    '-of', 'json', url], { env, stdio: ['ignore', 'pipe', 'ignore'], signal, timeout: 45000 });
  const result = await collect(proc, 512 * 1024);
  const data = JSON.parse(result) as { streams: Stream[]; format: { duration?: string } };
  const video = data.streams.find(s => s.codec_type === 'video' && !s.disposition?.attached_pic);
  const audio = data.streams.filter(s => s.codec_type === 'audio');
  if (!video && !audio.length) throw new Error('No media');
  function track(s: Stream): MediaTrack {
    const label = [s.tags?.language, s.tags?.title?.slice(0, 100), s.codec_name].filter(Boolean).join(' · ');
    return { index: s.index, label: `#${s.index}  ${label}` };
  }
  const subtitles = data.streams.filter(s => s.codec_type === 'subtitle').map(s => ({
    ...track(s), bitmap: /^(hdmv_pgs_subtitle|dvd_subtitle|dvb_subtitle|xsub)$/.test(s.codec_name),
  }));
  const ext = file.name.split('.').pop()!.toLowerCase();
  const mime = ({ mp4: 'video/mp4', m4v: 'video/mp4', webm: 'video/webm', mp3: 'audio/mpeg',
    m4a: 'audio/mp4', ogg: 'audio/ogg', wav: 'audio/wav', flac: 'audio/flac' } as Record<string, string>)[ext];
  const direct = !!mime && (!video || ['h264','vp8','vp9','av1'].includes(video.codec_name))
    && audio.length <= 1 && (!audio.length || /^(aac|opus|mp3|vorbis|flac|pcm_s16le)$/.test(audio[0]!.codec_name));
  return { mime, video: video?.index, direct, duration: Number(data.format.duration) || 0,
    audio: audio.map(track), subtitles };
}

async function collect(proc: ReturnType<typeof spawn>, limit: number) {
  const chunks: Buffer[] = [];
  let size = 0;
  proc.stdout!.on('data', (chunk: Buffer) => {
    size += chunk.length;
    if (size > limit) proc.kill('SIGKILL');
    else chunks.push(chunk);
  });
  const [code] = await once(proc, 'close');
  if (code !== 0 || size > limit) throw new Error('Media conversion failed');
  return Buffer.concat(chunks).toString();
}

export async function sidecar(bytes: Buffer, signal: AbortSignal, start = 0) {
  const proc = spawn('ffmpeg', ['-nostdin', '-v', 'error', '-protocol_whitelist', 'pipe',
    '-format_whitelist', 'srt,webvtt,ass', '-i', 'pipe:0', '-ss', String(start), '-f', 'webvtt', 'pipe:1'],
    { env, stdio: ['pipe', 'pipe', 'ignore'], signal, timeout: 10000 });
  proc.stdin.on('error', () => {});
  proc.stdin.end(bytes);
  return collect(proc, 8 * 1024 ** 2);
}

export async function convert(url: string, res: ServerResponse, signal: AbortSignal,
  video: number | undefined, audio: number | undefined, sub: MediaTrack | undefined, start: number,
  captions: (stream: Readable) => void) {
  const args = ['-nostdin', ...input, '-threads', '2', '-ss', String(start)];
  // Avoid consuming an entire film while the member watches the first scene.
  args.push('-readrate', '1.25', '-readrate_initial_burst', '10', '-i', url);
  if (video != null) {
    const scale = "scale='min(iw,1920)':'min(ih,1080)':force_original_aspect_ratio=decrease:force_divisible_by=2";
    if (sub?.bitmap) {
      args.push('-filter_complex', `[0:${video}][0:${sub.index}]overlay,${scale}[v]`, '-map', '[v]');
    } else {
      args.push('-map', `0:${video}`, '-vf', scale);
    }
    args.push('-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-threads', '2', '-preset', 'veryfast', '-crf', '22', '-g', '48');
  }
  if (audio != null) args.push('-map', `0:${audio}`, '-c:a', 'aac', '-ac', '2', '-b:a', '192k');
  args.push('-movflags', '+frag_keyframe+empty_moov+default_base_moof', '-frag_duration', '1500000', '-f', 'mp4', 'pipe:1');
  // Demux subtitles during playback, never scan a whole film to extract them.
  // The input seek starts at an earlier keyframe. Without an output start, lines from
  // before the seek are kept, and FFmpeg shifts every line so the first one is at zero.
  if (sub && !sub.bitmap) args.push('-ss', '0', '-map', `0:${sub.index}`, '-f', 'webvtt', '-flush_packets', '1', 'pipe:3');
  const proc = spawn('ffmpeg', args, { env, signal, killSignal: 'SIGKILL', stdio: ['ignore', 'pipe', 'ignore', 'pipe'] });
  const closed = once(proc, 'close');
  if (sub && !sub.bitmap) captions(proc.stdio[3] as Readable);
  try {
    const [[code]] = await Promise.all([closed, pipeline(proc.stdout, res, { signal, end: false })]);
    if (code !== 0) throw new Error('Transcode failed');
    res.end();
  } finally {
    if (proc.exitCode === null) proc.kill('SIGKILL');
  }
}
