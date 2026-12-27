import { afterEach, describe, expect, it, vi } from 'vitest';
import { createHash } from 'node:crypto';
import bencode from 'bencode';
import { byteRange, PieceReader, PlaybackMeter, readSource } from '../server/media/source';
import { playerSchema, playableHash, playerSettings } from '../server/media/policy';
import { personalizeTorrent } from '../server/utils/torrentDownload';
import demo from '../server/media/demo.json';
import { mediaCost, type PlayerSettings } from '../shared/utils/mediaPlayer';

const config = vi.hoisted(() => vi.fn());
vi.mock('../server/utils/settings', () => ({
  SETTINGS_KEYS: { MEDIA_PLAYER: 'media_player' }, getSetting: config, getSettingFresh: config,
}));

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

const policy: PlayerSettings = { enabled: true, percent: 40, billing: 'pieces', intro: true };
const file = { index: 0, name: 'movie.mkv', size: 23, offset: 7 };

describe('playback settings', () => {
  it('defaults to free only on the demo and preserves the admin choice', async () => {
    config.mockResolvedValue(null);
    vi.stubEnv('TRACKARR_DEMO', 'false');
    expect(await playerSettings()).toMatchObject({ enabled: false, percent: 100 });
    vi.stubEnv('TRACKARR_DEMO', 'true');
    expect(await playerSettings()).toMatchObject({ enabled: false, percent: 0 });
    config.mockResolvedValue(JSON.stringify(policy));
    expect(await playerSettings()).toEqual(policy);
  });

  it('fails closed without an explicit valid setting', async () => {
    for (const raw of [null, '{}', 'oops', JSON.stringify({ ...policy, percent: 101 })]) {
      config.mockResolvedValue(raw);
      expect((await playerSettings()).enabled).toBe(false);
    }
    for (const percent of [-1, 0.1, '100', null]) {
      expect(playerSchema.safeParse({ ...policy, percent }).success).toBe(false);
    }
    config.mockResolvedValue(JSON.stringify(policy));
    expect(await playerSettings()).toEqual(policy);
  });

  it('limits the demo to the pinned film and keeps the seed hash when personalized', () => {
    vi.stubEnv('TRACKARR_DEMO', 'true');
    expect(playableHash('b'.repeat(40))).toBe(false);
    const data = Buffer.from(demo.torrent, 'base64');
    expect(bencode.decode(data).announce).toBeUndefined();
    const torrent = personalizeTorrent(data, 'https://tracker.test/announce', [], 'private', true);
    expect(readSource(torrent, demo.hash).files[0]).toMatchObject({ name: 'ALMA-ESO.mkv', size: demo.size });
    expect(playableHash(demo.hash)).toBe(true);
    expect(() => readSource(data, '0'.repeat(40))).toThrow();
  });
});

describe('ratio', () => {
  it.each([0, 1, 40, 100])('counts overlapping reads once at %i percent', async percent => {
    const debit = vi.fn(async (_bytes: number) => {});
    const meter = new PlaybackMeter({ ...policy, percent }, file, 10, debit);
    await Promise.all([0, 2, 0, 3, 1, 2].map(i => meter.record(i)));
    expect(debit.mock.calls.reduce((sum, [n]) => sum + n, 0)).toBe(Math.floor(23 * percent / 100));
    if (!percent) expect(debit).not.toHaveBeenCalled();
  });

  it('charges only the selected file once, including simultaneous reads', async () => {
    const debit = vi.fn(async (_bytes: number) => {});
    const meter = new PlaybackMeter({ ...policy, billing: 'file' }, file, 10, debit);
    await Promise.all([meter.record(2), meter.record(0)]);
    expect(debit).toHaveBeenCalledExactlyOnceWith(9);
    expect(mediaCost(Number.MAX_SAFE_INTEGER, 100)).toBe(Number.MAX_SAFE_INTEGER);
  });
});

describe('media ranges', () => {
  it('accepts suffixes and open ranges but rejects unsatisfiable and multipart requests', () => {
    expect(byteRange('bytes=-4', 42)).toEqual({ start: 38, end: 41 });
    expect(byteRange('bytes=10-', 42)).toEqual({ start: 10, end: 41 });
    expect(byteRange('bytes=1-99', 42)).toEqual({ start: 1, end: 41 });
    for (const h of ['bytes=-', 'bytes=42-', 'bytes=3-2', 'bytes=0-1,3-4', 'bytes=-0']) {
      expect(byteRange(h, 42)).toBeNull();
    }
  });

  function setup() {
    vi.stubEnv('TRACKER_INTERNAL_TOKEN', 'local');
    vi.stubEnv('TRACKER_INTERNAL_URL', 'http://localhost:8090');
    const sha = (s: string | Uint8Array) => createHash('sha1').update(s).digest();
    const info = {
      name: 'season', files: [{ path: ['a.txt'], length: 3 }, { path: ['episode.mkv'], length: 6 },
        { path: ['subs.srt'], length: 2 }],
      'piece length': 5, pieces: Buffer.concat(['abc12', '3456x', 'y'].map(sha)), private: 1,
    };
    const source = readSource(Buffer.from(bencode.encode({ info, 'url-list': ['http://example.test'] })),
      sha(bencode.encode(info)).toString('hex'));
    return { reader: new PieceReader(source), source };
  }
  it('validates pieces across response chunks and clips adjacent files', async () => {
    const { reader, source } = setup();
    const request = vi.fn(async () => new Response(new ReadableStream({
      start(c) { for (const str of ['a','bc123','456x']) c.enqueue(Buffer.from(str)); c.close(); },
    })));
    vi.stubGlobal('fetch', request);
    expect(source.files).toHaveLength(1);
    expect(source.subtitles[0]?.offset).toBe(9);
    const read = async () => Buffer.concat(await Array.fromAsync(reader.read(source.files[0]!, 1, 4, new AbortController().signal))).toString();
    expect(await read()).toBe('2345');
    expect(await read()).toBe('2345');
    expect(request).toHaveBeenCalledOnce();
    expect(request).toHaveBeenCalledWith(expect.stringMatching(/^http:\/\/localhost:8090\/internal\/media\//), expect.anything());
  });
  it('never sends or bills a corrupt piece', async () => {
    const { reader, source } = setup();
    vi.stubGlobal('fetch', async () => new Response('12345'));
    const debit = vi.fn();
    const media = source.files[0]!;
    const meter = new PlaybackMeter(policy, media, 5, debit);
    await expect(reader.read(media, 0, 1, new AbortController().signal, meter).next()).rejects.toThrow();
    expect(debit).not.toHaveBeenCalled();
  });
});

it('receives subtitle cues before EOF across UTF-8 and timestamp boundaries', async () => {
  const { readMediaCues } = await import('../app/utils/mediaCues');
  const input = new TransformStream<Uint8Array, Uint8Array>();
  const writer = input.writable.getWriter();
  const cue = vi.fn();
  const done = readMediaCues(input.readable, cue);
  const bytes = new TextEncoder().encode('WEBVTT\n\n00:01.100 --> 00:04.500\nÉté\nà la mer\n\n01:00:00.000 --> 01:00:08.000\nEnd');
  for (const byte of bytes) await writer.write(Uint8Array.of(byte));
  expect(cue).toHaveBeenCalledExactlyOnceWith(1.1, 4.5, 'Été\nà la mer');
  await writer.close();
  await done;
  expect(cue).toHaveBeenLastCalledWith(3600, 3608, 'End');
});
