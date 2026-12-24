import { afterEach, describe, expect, it, vi } from 'vitest';
import { createHash } from 'node:crypto';
import bencode from 'bencode';
import { SeedClient } from '../shared/utils/release/seedClient';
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
