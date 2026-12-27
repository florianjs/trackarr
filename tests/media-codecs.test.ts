// Opt in on a machine with FFmpeg and loopback sockets available:
// TRACKARR_TEST_MEDIA=1 npx vitest run tests/media-codecs.test.ts
import { execFileSync } from 'node:child_process';
import { once } from 'node:events';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { createHash } from 'node:crypto';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it, vi } from 'vitest';
import { convert, probe, sidecar, withSource } from '../server/media/codec';
import { PieceReader, PlaybackMeter } from '../server/media/source';

it.skipIf(process.env.TRACKARR_TEST_MEDIA !== '1')('probes a verified MP4, seeks and converts it to fragmented MP4 with sound', async () => {
  const film = readFileSync('public/intro.mp4');
  const file = { index: 0, name: 'intro.mp4', offset: 0, size: film.length };
  const length = 256 * 1024;
  const hashes = [];
  for (let n = 0; n < film.length; n += length) {
    hashes.push(createHash('sha1').update(film.subarray(n, n + length)).digest());
  }
  const reader = new PieceReader({ files: [file], subtitles: [], hash: '1'.repeat(40),
    total: film.length, length, hashes: Buffer.concat(hashes) });
  const seed = createServer((req, res) => {
    if (req.headers.authorization !== 'Bearer local-test') return res.writeHead(401).end();
    const query = new URL(req.url!, 'http://localhost').searchParams;
    res.end(film.subarray(Number(query.get('first')) * length, (Number(query.get('last')) + 1) * length));
  });
  const signal = AbortSignal.timeout(20000);
  const debit = vi.fn(async (_bytes: number) => {});
  const meter = new PlaybackMeter({ enabled: true, percent: 50, billing: 'file', intro: false }, file, length, debit);
  const web = createServer();
  async function listen(server: typeof web) {
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    const address = server.address();
    if (!address || typeof address === 'string') throw new Error('No listener');
    return 'http://127.0.0.1:' + address.port;
  }
  try {
    vi.stubEnv('TRACKER_INTERNAL_URL', await listen(seed));
    vi.stubEnv('TRACKER_INTERNAL_TOKEN', 'local-test');
    const meta = await withSource(reader, file, signal, url => probe(url, file, signal));
    expect(meta.direct).toBe(true);
    expect(meta.audio).toHaveLength(1);
    expect(debit).not.toHaveBeenCalled();
    web.on('request', (_, res) => {
      withSource(reader, file, signal, url =>
        convert(url, res, signal, meta.video, meta.audio[0]!.index, undefined, 2, () => {}), meter)
        .catch(() => res.destroy());
    });
    const output = Buffer.from(await (await fetch(await listen(web), { signal })).arrayBuffer());
    expect(output.includes('moof')).toBe(true);
    expect(output.includes('mp4a')).toBe(true);
    expect(debit).toHaveBeenCalledExactlyOnceWith(Math.floor(film.length / 2));
    const srt = Buffer.from('1\n00:00:02,000 --> 00:00:04,000\nHello\n');
    expect(await sidecar(srt, signal, 1)).toContain('00:01.000 --> 00:03.000');
  } finally {
    vi.unstubAllEnvs();
    for (const server of [web, seed]) {
      server.close();
      server.closeAllConnections();
    }
  }
}, 25000);

it.skipIf(process.env.TRACKARR_TEST_MEDIA !== '1')('keeps subtitles in time after a jump', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'trackarr-media-'));
  const time = (s: number) => `00:00:${String(s).padStart(2, '0')},000`;
  const web = createServer();
  try {
    writeFileSync(join(dir, 'a.srt'), Array.from({ length: 10 }, (_, i) =>
      `${i + 1}\n${time(i * 3)} --> ${time(i * 3 + 3)}\nLine ${i * 3}\n`).join('\n'));
    // One keyframe every 10 seconds, so the jump starts reading well before its target
    execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'testsrc2=s=160x90:r=10:d=30', '-i', join(dir, 'a.srt'),
      '-map', '0', '-map', '1', '-c:v', 'libx264', '-g', '100', '-c:s', 'srt', join(dir, 'a.mkv')]);
    const film = readFileSync(join(dir, 'a.mkv'));
    const file = { index: 0, name: 'a.mkv', offset: 0, size: film.length };
    const reader = { pieceLength: 65536, async *read(_file: unknown, start: number, end: number) { yield film.subarray(start, end + 1); } } as unknown as PieceReader;
    const signal = AbortSignal.timeout(20000);
    let vtt = '';
    web.on('request', (_, res) => {
      withSource(reader, file, signal, url => convert(url, res, signal, 0, undefined, { index: 1, label: 'srt' }, 18,
        stream => { stream.on('data', data => { vtt += data; }); })).catch(() => res.destroy());
    });
    web.listen(0, '127.0.0.1');
    await once(web, 'listening');
    await (await fetch('http://127.0.0.1:' + (web.address() as { port: number }).port, { signal })).arrayBuffer();
    expect(/-->.*\n(.*)/.exec(vtt)?.[1]).toBe('Line 18');
    expect(vtt).toContain('00:00.000 --> 00:03.000');
    expect(vtt).toContain('00:03.000 --> 00:06.000\nLine 21');
  } finally {
    web.close();
    web.closeAllConnections();
    rmSync(dir, { recursive: true });
  }
}, 25000);
