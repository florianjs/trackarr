import { afterEach, describe, expect, it, vi } from 'vitest';
import { createHash } from 'node:crypto';
import bencode from 'bencode';
import { normalizeTorrent } from '../server/utils/torrentFile';
import { personalizeTorrent } from '../server/utils/torrentDownload';
import { findSeedMatch, prepareSeed, MAX_TORRENT_BYTES } from '../shared/utils/release/crossSeed';
import { SeedClient, SeedRequestError } from '../shared/utils/release/seedClient';

const source = 'new.example';
const leak = 'https://old.invalid/secret';
const info = {
  private: 1, source: 'old', name: 'Été', 'piece length': 16384, pieces: Buffer.alloc(40, 42),
  files: [
    { length: 10, path: ['a.bin'] }, { length: 0, path: ['empty'] },
    { length: 16380, path: ['pack', 'b.bin'] },
  ],
};
function make(changes = {}) {
  return bencode.encode({
    announce: leak, 'announce-list': [[leak]], 'url-list': [leak], 'httpseeds': [leak],
    comment: leak, nodes: [[leak, 1]], info: { ...info, ...changes },
  });
}
const input = { name: 'personal.torrent', read: async () => make() };
const signal = new AbortController().signal;
const hash = (data: Uint8Array) => createHash('sha1').update(data).digest('hex');

describe('member migration', () => {
  afterEach(() => vi.unstubAllGlobals());
  const item = prepareSeed(make(), 'migrate', source);
  const other = prepareSeed(make(), 'cross-seed', source);
  const exact = { hash: item.original, fingerprint: null, approved: true };
  const compatible = { hash: other.hash, fingerprint: item.fingerprint, approved: true };
  const client = () => new SeedClient('migrate', source, 10);
  it('only compares identifiers, prefers the original task and cannot publish', async () => {
    const fetch = vi.fn(async (_url: string, init: RequestInit) => {
      expect(JSON.parse(String(init.body))).toEqual({ hashes: [item.original], fingerprints: [item.fingerprint] });
      return Response.json([compatible, exact]);
    });
    vi.stubGlobal('fetch', fetch);
    const tool = client();
    const [row, duplicate] = await tool.scan([input, input], signal);
    expect(row?.hash).toBe(item.original);
    expect(duplicate?.status).toBe('duplicate');
    await expect(tool.publish({ ...row!, status: 'missing' }, '', [], signal, () => {})).rejects.toThrow();
    expect(fetch).toHaveBeenCalledOnce();
  });
  it('does not expose pending releases or silently switch swarms', async () => {
    vi.stubGlobal('fetch', async () => Response.json([compatible, { ...exact, approved: false }]));
    const [row] = await client().scan([input], signal);
    expect(row?.status).toBe('pending');
    expect(row?.hash).toBeUndefined();
  });
  it('checks compatible metadata again and refuses a changed payload', async () => {
    vi.stubGlobal('fetch', async () => Response.json([compatible]));
    const tool = client();
    const [row] = await tool.scan([input], signal);
    expect(row?.hash).toBe(other.hash);
    vi.stubGlobal('fetch', async () => new Response(make({ name: 'other' })));
    await expect(tool.download(row!, signal)).rejects.toThrow('differs');
  });
  it('keeps unsafe or public metadata out of the lookup', async () => {
    const fetch = vi.fn();
    vi.stubGlobal('fetch', fetch);
    const rows = await client().scan([{ ...input, read: async () => make({ source: leak }) },
      { ...input, read: async () => make({ private: 0 }) }], signal);
    expect(rows.map(r => r.status)).toEqual(['unsafe', 'unsafe']);
    expect(fetch).not.toHaveBeenCalled();
  });
});

describe('torrent recovery', () => {
  it('keeps the original private hash, not the personal metadata, through upload and download', () => {
    const prepared = prepareSeed(make(), 'rescue', source);
    expect(prepared.hash).toBe(hash(bencode.encode(info)));
    expect(prepared.original).toBe(prepared.hash);
    const saved = normalizeTorrent(prepared.torrent);
    expect(saved.infoHash).toBe(prepared.original);
    expect(saved.fingerprint).toBe(prepared.fingerprint);
    const decoded = bencode.decode(saved.data);
    expect(Object.keys(decoded)).toEqual(['info']);
    const file = personalizeTorrent(saved.data, 'https://new.example/announce', [], 'fresh', true);
    expect(file.includes('secret')).toBe(false);
    expect(file.includes('passkey=fresh')).toBe(true);
    expect(hash(bencode.encode(bencode.decode(file).info))).toBe(prepared.original);
  });

  it.each([{ private: 0 }, { source: leak }, { comment: leak }, { foo: 2 }])('refuses unsafe rescue %o', changes => {
    expect(() => prepareSeed(make(changes), 'rescue', source)).toThrow('Cannot preserve');
  });

  it('checks original bytes, even if a decoder would have normalised them', () => {
    const raw = Buffer.from(make()).toString('latin1').replace('7:privatei1e', '7:privatei01e');
    expect(() => prepareSeed(Buffer.from(raw, 'latin1'), 'rescue', source)).toThrow();
  });
});

describe('cross-seed', () => {
  it('creates one deterministic local swarm without touching the data layout', () => {
    const a = prepareSeed(make({ private: 0, source: leak, extra: leak }), 'cross-seed', source);
    const b = prepareSeed(make(), 'cross-seed', source);
    expect(a.hash).not.toBe(a.original);
    expect(a.hash).toBe(b.hash);
    expect(a.size).toBe(16390);
    expect(a.name).toBe('Été');
    expect(Buffer.from(a.torrent).includes('secret')).toBe(false);
    expect(bencode.decode(a.torrent)).toEqual(bencode.decode(bencode.encode({ info: { ...info, source } })));
    expect(normalizeTorrent(a.torrent).infoHash).toBe(a.hash);
    expect(normalizeTorrent(make()).fingerprint).toBe(a.fingerprint);
  });

  it('preserves a single file as a single file', () => {
    const single = bencode.encode({ info: { name: 'a', length: 1, 'piece length': 16384, pieces: Buffer.alloc(20) } });
    const output = prepareSeed(single, 'cross-seed', source);
    expect(bencode.decode(output.torrent).info).toMatchObject({ length: 1, private: 1 });
    expect(bencode.decode(output.torrent).info.files).toBeUndefined();
  });

  it.each([{ pieces: Buffer.alloc(40, 9) }, { name: 'another' }, { files: [...info.files].reverse() },
    { 'piece length': 8195 }])('never matches by size and display name alone %o', changes => {
    expect(normalizeTorrent(make(changes)).fingerprint).not.toBe(normalizeTorrent(make()).fingerprint);
  });

  it.each([{ files: [{ path: ['..'], length: 16390 }] }, { length: 1 }, { 'meta version': 2 },
    { pieces: Buffer.alloc(20) }, { 'piece length': 0 }, { files: [{ length: -1, path: ['a'] }] },
    { files: [{ length: 16390, path: ['a'], attr: 'l' }] }])('rejects invalid or unsupported layouts %o', changes => {
    expect(() => prepareSeed(make(changes), 'cross-seed', source)).toThrow();
  });

  it('bounds malformed input before decoding', () => {
    for (const bad of [Buffer.alloc(MAX_TORRENT_BYTES + 1), Buffer.from('d1:a-4:be'),
      Buffer.from('d4:info' + 'l'.repeat(10000)), make().slice(0, -1), Buffer.from('de')]) {
      expect(() => prepareSeed(bad, 'cross-seed', source)).toThrow();
    }
  });

  it('prefers the target hash, accepts other compatible swarms, excludes the source in parallel mode', () => {
    const item = prepareSeed(make(), 'cross-seed', source);
    const other = { hash: 'a'.repeat(40), fingerprint: item.fingerprint, approved: true };
    const exact = { ...other, hash: item.hash };
    const original = { ...other, hash: item.original };
    expect(findSeedMatch(item, 'cross-seed', [other, exact])).toBe(exact);
    expect(findSeedMatch(item, 'cross-seed', [original, other])).toBe(other);
    expect(findSeedMatch(item, 'cross-seed', [original])).toBeUndefined();
    expect(findSeedMatch(item, 'rescue', [other])).toBeUndefined();
  });
});

describe('batch client', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('only sends hashes in preview, deduplicates and isolates bad files', async () => {
    const fetch = vi.fn(async (_url: string, _init: RequestInit) => Response.json([]));
    vi.stubGlobal('fetch', fetch);
    const client = new SeedClient('cross-seed', source, 10);
    const rows = await client.scan([input, input, { ...input, read: async () => Buffer.from('bad') }], signal);
    expect(rows.map(r => r.status)).toEqual(['missing', 'duplicate', 'invalid']);
    expect(fetch).toHaveBeenCalledOnce();
    expect(JSON.parse(String(fetch.mock.calls[0]![1].body))).toEqual({
      hashes: [rows[0]!.preview!.hash], fingerprints: [rows[0]!.preview!.fingerprint],
    });
  });

  it('does not offer to publish the same hash as a second swarm', async () => {
    vi.stubGlobal('fetch', async () => Response.json([]));
    const local = { ...input, read: async () => make({ source }) };
    const [row] = await new SeedClient('cross-seed', source, 10).scan([local], signal);
    expect(row?.status).toBe('same');
  });

  it('does not send changed input after preview', async () => {
    const fetch = vi.fn(async () => Response.json([]));
    vi.stubGlobal('fetch', fetch);
    const client = new SeedClient('rescue', source, 10);
    const [row] = await client.scan([{ ...input }], signal);
    row!.input.read = async () => make({ name: 'changed' });
    await expect(client.publish(row!, '', [], signal, () => {})).rejects.toThrow('Source changed');
    expect(fetch).toHaveBeenCalledOnce();
  });

  it('checks moderation, sanitized payload and personalized download integrity', async () => {
    const item = prepareSeed(make(), 'cross-seed', source);
    const fetch = vi.fn(async (url: string, init: RequestInit) => {
      if (url.endsWith('matches')) return Response.json([]);
      if (url.endsWith('download')) return new Response(Buffer.from(make()));
      const body = init.body as FormData;
      expect(body.get('categoryId')).toBe('selected');
      const file = body.get('torrent') as File;
      expect(file.name).toBe('release.torrent');
      expect(new Uint8Array(await file.arrayBuffer())).toEqual(item.torrent);
      return Response.json({ data: { infoHash: item.hash, isApproved: false } });
    });
    vi.stubGlobal('fetch', fetch);
    const client = new SeedClient('cross-seed', source, 10);
    const [row] = await client.scan([input], signal);
    await client.publish(row!, 'selected', [], signal, () => {});
    expect(row).toMatchObject({ status: 'pending', hash: item.hash });
    await expect(client.download(row!, signal)).rejects.toThrow('differs');
  });

  it('honors Retry-After once for the legacy key without changing the request', async () => {
    vi.useFakeTimers();
    try {
      const fetch = vi.fn()
        .mockResolvedValueOnce(new Response(null, { status: 429, headers: { 'Retry-After': '2' } }))
        .mockResolvedValueOnce(Response.json([]));
      vi.stubGlobal('fetch', fetch);
      const waiting = vi.fn();
      const client = new SeedClient('rescue', source, 10, '', 'test-key', false, waiting);
      const pending = client.scan([input], signal);
      await vi.advanceTimersByTimeAsync(1999);
      expect(waiting).toHaveBeenCalledWith(2);
      expect(fetch).toHaveBeenCalledOnce();
      await vi.advanceTimersByTimeAsync(1);
      expect((await pending)[0]?.status).toBe('missing');
      expect(fetch).toHaveBeenCalledTimes(2);
      expect(fetch.mock.calls[0]?.[1].body).toBe(fetch.mock.calls[1]?.[1].body);
    } finally {
      vi.useRealTimers();
    }
  });

  it('stops on authentication failure instead of treating everything as missing', async () => {
    vi.stubGlobal('fetch', async () => new Response(null, { status: 403 }));
    await expect(new SeedClient('rescue', source, 10).scan([input], signal)).rejects.toThrow(SeedRequestError);
  });
});
