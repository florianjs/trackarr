import { randomUUID } from 'node:crypto';
import bencode from 'bencode';
import { strFromU8, unzipSync } from 'fflate';
import postgres from 'postgres';
import { describe, expect, it, vi } from 'vitest';
import { torrentArchiveName } from '../shared/utils/downloadFilename';

const url = process.env.PAGES_TEST_DATABASE_URL;
const hash = 'ab'.repeat(20);

describe('names inside the archive', () => {
  it('cannot leave the folder the ZIP is extracted to', () => {
    expect(torrentArchiveName('../../etc/passwd', hash)).toBe('_.._etc_passwd [abababababab].torrent');
    expect(torrentArchiveName('C:\\x\u0000\u202e', hash)).toBe('C__x__ [abababababab].torrent');
    expect(torrentArchiveName('..', hash)).toBe('torrent [abababababab].torrent');
  });

  it('keeps other alphabets and cuts on a whole character', () => {
    expect(torrentArchiveName('فيلم 2026', hash)).toBe('فيلم 2026 [abababababab].torrent');
    const long = torrentArchiveName('🎬'.repeat(100), hash);
    expect(Buffer.byteLength(long)).toBeLessThan(255);
    expect(long.startsWith('🎬'.repeat(50) + ' [')).toBe(true);
  });
});

describe('archive parts', () => {
  it('splits on the number of torrents and on their size', async () => {
    vi.stubEnv('DATABASE_URL', process.env.DATABASE_URL || 'postgres://localhost/unused');
    const { splitArchive } = await import('../server/utils/torrentArchive');
    const rows = ['a', 'b', 'c', 'd', 'e'].map((id) => ({ id, bytes: id === 'd' ? 90 : 10 }));
    expect(splitArchive([])).toEqual([]);
    expect(splitArchive(rows, 2, 1000).map((p) => p.from + p.to + p.count)).toEqual(['ab2', 'cd2', 'ee1']);
    expect(splitArchive(rows, 10, 100).map((p) => p.from + p.to + p.bytes)).toEqual(['ac30', 'de100']);
    // A single file over the limit still gets its own archive
    expect(splitArchive(rows, 10, 50).map((p) => p.count)).toEqual([3, 1, 1]);
    vi.unstubAllEnvs();
    vi.resetModules();
  });
});

it.skipIf(!url)('streams every published torrent once with the passkey of the admin', async () => {
  const scoped = new URL(url!);
  expect(['localhost', '127.0.0.1']).toContain(scoped.hostname);
  const namespace = 'torrent_archive_' + randomUUID().replaceAll('-', '');
  const sql = postgres(url!, { max: 1, onnotice: () => {} });
  let close: (() => Promise<void>) | undefined;
  try {
    await sql.unsafe('create schema ' + namespace);
    await sql.unsafe('set search_path to ' + namespace);
    await sql.unsafe(`create table torrents (id text primary key, info_hash text unique, name text,
      torrent_data bytea, is_active boolean default true, is_approved boolean default true, storage_hold text)`);
    const file = bencode.encode({ announce: 'https://old.example', info: { length: 1, name: 'x', 'piece length': 16384, pieces: Buffer.alloc(20) } });
    const insert = (i: number, extra: Record<string, unknown> = {}) => sql`insert into torrents ${sql({
      id: String(i).padStart(3, '0'), info_hash: String(i).padStart(40, '0'), name: 'Same name', torrent_data: Buffer.from(file), ...extra })}`;
    for (let i = 0; i < 23; i++) await insert(i, { info_hash: String(i).padEnd(12, 'f').padEnd(40, '0') });
    await insert(90, { is_approved: false });
    await insert(91, { is_active: false });
    await insert(92, { storage_hold: 'strict' });
    await insert(93, { torrent_data: null });
    await insert(94, { torrent_data: Buffer.from('broken'), name: 'Broken\nfile' });

    scoped.searchParams.set('options', '-c search_path=' + namespace);
    vi.stubEnv('DATABASE_URL', scoped.toString());
    close = (await import('../server/db')).closeDatabase;
    const { listArchiveParts, torrentArchive } = await import('../server/utils/torrentArchive');
    const { personalizeTorrent } = await import('../server/utils/torrentDownload');
    const read = async (from: string, to: string) => {
      const chunks: Uint8Array[] = [];
      for await (const chunk of torrentArchive(from, to, (data) => personalizeTorrent(data, 'https://t.example/announce', [], 'admin-key'))) chunks.push(chunk);
      return unzipSync(Buffer.concat(chunks));
    };

    const parts = await listArchiveParts();
    expect(parts).toEqual([{ from: '000', to: '094', count: 24, bytes: 23 * file.length + 6 }]);
    const files = await read(parts[0]!.from, parts[0]!.to);
    const { 'skipped.txt': skipped, ...torrents } = files;
    expect(strFromU8(skipped!)).toBe('94'.padStart(40, '0') + ' Broken file\n');
    expect(Object.keys(torrents)).toHaveLength(23);
    for (const data of Object.values(torrents)) {
      const announce = Buffer.from((bencode.decode(Buffer.from(data)) as { announce: Uint8Array }).announce).toString();
      expect(announce).toContain('admin-key');
      expect(announce).not.toContain('old.example');
    }
    // Both ends are included, and a full last batch ends cleanly
    expect(Object.keys(await read('003', '012'))).toHaveLength(10);
  } finally {
    await close?.();
    await sql.unsafe(`drop schema if exists ${namespace} cascade`);
    await sql.end();
    vi.unstubAllEnvs();
  }
});
