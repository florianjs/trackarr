import { afterEach, describe, expect, it, vi } from 'vitest';
import { createHash } from 'node:crypto';
import bencode from 'bencode';
import { SeedClient } from '../shared/utils/release/seedClient';
import { isOutage } from '../shared/utils/release/seedQueue';
import { prepareSeed } from '../shared/utils/release/crossSeed';

const source = 'new.example';
const signal = new AbortController().signal;
const foreign = bencode.encode({ announce: 'https://old.invalid/secret', info: {
  length: 4, name: 'Movie.2024.mkv', 'piece length': 16384, pieces: createHash('sha1').update('data').digest(), private: 1, source: 'OLD',
} });
// What a member downloads from this site, or builds for it
const own = prepareSeed(new Uint8Array(foreign), 'cross-seed', source);
const input = { name: 'own.torrent', read: async () => new Uint8Array(own.torrent) };
const bulk = () => new SeedClient('cross-seed', source, 10, '', '', true);
const listed = [{ hash: own.hash, fingerprint: null, approved: true }];
const json = (value: unknown) => new Response(JSON.stringify(value));

afterEach(() => vi.unstubAllGlobals());

describe('bulk upload of torrents made for this site', () => {
  it('offers them when missing, and recognises them once published', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => json([])));
    expect((await bulk().scan([input], signal))[0]!.status).toBe('missing');
    vi.stubGlobal('fetch', vi.fn(async () => json(listed)));
    expect((await bulk().scan([input], signal))[0]).toMatchObject({ status: 'matched', hash: own.hash });
  });

  it('recognises a release listed under its original hash', async () => {
    // The normal upload page keeps the source tag, so the listed hash is the file's own
    const file = { name: 'old.torrent', read: async () => new Uint8Array(foreign) };
    const original = [{ hash: own.original, fingerprint: own.fingerprint, approved: true }];
    vi.stubGlobal('fetch', vi.fn(async () => json(original)));
    expect(own.original).not.toBe(own.hash);
    expect((await bulk().scan([file], signal))[0]).toMatchObject({ status: 'matched', hash: own.original });
    expect((await new SeedClient('cross-seed', source, 10).scan([file], signal))[0]!.status).toBe('missing');
  });

  it('finds the original hash without the optional content index, 200 hashes at a time', async () => {
    const files = Array.from({ length: 101 }, (_, i) => {
      const data = bencode.encode({ info: { length: 4, name: `Movie.${i}.mkv`, 'piece length': 16384,
        pieces: createHash('sha1').update(String(i)).digest(), private: 1, source: 'OLD' } });
      return { name: `${i}.torrent`, read: async () => new Uint8Array(data) };
    });
    const asked: string[][] = [];
    const reads = vi.fn();
    vi.stubGlobal('fetch', vi.fn(async (_url: string, init: { body: string }) => {
      const { hashes } = JSON.parse(init.body) as { hashes: string[] };
      asked.push(hashes);
      if (asked.length === 2) return new Response(null, { status: 502 });
      return json(hashes.map(hash => ({ hash, fingerprint: null, approved: true })));
    }));
    const originals = await Promise.all(files.map(async f => prepareSeed(await f.read(), 'cross-seed', source).original));
    // The second lookup fails once: only that lookup is made again
    const rows = await bulk().scan(files.map(f => ({ ...f, read: () => { reads(); return f.read(); } })), signal, undefined,
      lookup => lookup().catch(lookup));
    expect(asked.map(h => h.length)).toEqual([200, 2, 2]);
    expect(asked.flat()).toEqual(expect.arrayContaining(originals));
    expect(rows.every(row => row.status === 'matched')).toBe(true);
    expect(reads).toHaveBeenCalledTimes(101);
  });

  it('recognises a group of copies when only the last one is listed', async () => {
    const copy = (tag: string) => {
      const { info } = bencode.decode(foreign);
      const data = new Uint8Array(bencode.encode({ info: { ...info, source: tag } }));
      return { name: tag, read: async () => data };
    };
    const files = ['ONE', 'TWO', 'THREE'].map(copy);
    const last = prepareSeed(await files[2]!.read(), 'cross-seed', source).original;
    vi.stubGlobal('fetch', vi.fn(async (_url: string, init: { body: string }) =>
      json((JSON.parse(init.body) as { hashes: string[] }).hashes.filter(hash => hash === last)
        .map(hash => ({ hash, fingerprint: null, approved: true })))));
    const rows = await bulk().scan(files, signal);
    expect(rows.map(row => row.status)).toEqual(['matched', 'duplicate', 'duplicate']);
    expect(rows[0]!.hash).toBe(last);
  });

  it('does not take a file broken since the scan for a network failure', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => json([])));
    let data = new Uint8Array(own.torrent);
    const client = bulk();
    const [row] = await client.scan([{ name: 'a.torrent', read: async () => data }], signal);
    data = new Uint8Array([0x64, 0x32, 0x3a, 0xff, 0xfe, 0x69, 0x31, 0x65, 0x65]); // a key that is not UTF-8
    expect(() => prepareSeed(data, 'cross-seed', source)).toThrow(TypeError);
    const error = await client.publish(row!, '', [], signal, () => {}).catch((e: unknown) => e);
    expect(error).toMatchObject({ message: 'Source changed' });
    expect(isOutage(error)).toBe(false);
  });

  it('keeps refusing them in the cross-seed mode', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => json(listed)));
    const [row] = await new SeedClient('cross-seed', source, 10).scan([input], signal);
    expect(row!.status).toBe('same');
    expect(row!.hash).toBeUndefined();
  });

  it('settles on the listed release when someone else published it meanwhile', async () => {
    let found: unknown = [];
    vi.stubGlobal('fetch', vi.fn(async (url: string) =>
      json(url.endsWith('/matches') ? found : { data: { infoHash: own.hash } })));
    const client = bulk();
    const [row] = await client.scan([input], signal);
    found = listed;
    await client.publish(row!, '', [], signal, () => {});
    expect(row).toMatchObject({ status: 'matched', hash: own.hash });
  });
});
