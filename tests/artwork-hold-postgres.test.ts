import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import postgres from 'postgres';
import { expect, it } from 'vitest';

const databaseUrl = process.env.ARTWORK_TEST_DATABASE_URL;
const migrations = new URL('../server/db/migrations/', import.meta.url);

it.skipIf(!databaseUrl)('preserves holds on upgrade and assigns a new revision to each decision', async () => {
  expect(['localhost', '127.0.0.1']).toContain(new URL(databaseUrl!).hostname);
  const [createHolds, installHooks] = await Promise.all([
    readFile(new URL('0058_torrent_artwork_holds.sql', migrations), 'utf8'),
    readFile(new URL('0059_artwork_hold_on_removal.sql', migrations), 'utf8'),
  ]);
  const client = postgres(databaseUrl!, { max: 1, onnotice: () => {} });
  const schema = 'artwork_hold_test_' + randomUUID().replaceAll('-', '');

  try {
    await client.begin(async tx => {
      await tx`create schema ${tx(schema)}`;
      await tx`select set_config('search_path', ${schema}, true)`;
      await tx`create table torrents (
        id text primary key, poster text, banner text, description text
      )`;
      await tx.unsafe(createHolds);
      await tx`insert into torrents (id, banner) values ('release', 'cover.webp')`;
      const stamp = '2026-01-01 00:00:00.001';
      await tx`insert into torrent_artwork_holds (torrent_id, kind, created_at)
        values ('release', 'poster', ${stamp}::timestamp)`;
      await tx.unsafe(installHooks);

      const [original] = await tx`select revision::text,
        created_at = ${stamp}::timestamp as same_time
        from torrent_artwork_holds where kind = 'poster'`;
      expect(original).toEqual({ revision: expect.any(String), same_time: true });

      await tx.unsafe(installHooks);
      const [unchanged] = await tx`select revision::text from torrent_artwork_holds where kind = 'poster'`;
      expect(unchanged?.revision).toBe(original?.revision);

      await tx`update torrents set poster = null, banner = null where id = 'release'`;
      const revisions = await tx`select kind, revision::text from torrent_artwork_holds order by kind`;
      expect(revisions).toEqual([
        { kind: 'banner', revision: expect.any(String) },
        { kind: 'poster', revision: expect.any(String) },
      ]);
      expect(revisions[1]?.revision).not.toBe(original?.revision);

      await tx`delete from torrent_artwork_holds where kind = 'poster'`;
      await tx`update torrents set poster = null where id = 'release'`;
      await tx`update torrent_artwork_holds set created_at = ${stamp}::timestamp where kind = 'poster'`;
      const [newHold] = await tx`select revision::text,
        created_at = ${stamp}::timestamp as same_time
        from torrent_artwork_holds where kind = 'poster'`;
      expect(newHold).toEqual({ revision: expect.any(String), same_time: true });
      expect(newHold?.revision).not.toBe(original?.revision);
      expect(newHold?.revision).not.toBe(revisions[1]?.revision);
      await tx`drop schema ${tx(schema)} cascade`;
    });
  } finally {
    await client.end();
  }
}, 30_000);
