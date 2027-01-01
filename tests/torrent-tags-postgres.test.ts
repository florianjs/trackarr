import { randomUUID } from 'node:crypto';
import postgres from 'postgres';
import { expect, it, vi } from 'vitest';
import { MAX_UPLOAD_TAGS } from '../shared/utils/release/uploadLimits';
import { torrentTagIdsSchema } from '../server/utils/torrentTags';

const url = process.env.PAGES_TEST_DATABASE_URL;
const hash = 'a'.repeat(40);
const ids = ['tag-1080p', ...Array.from({ length: MAX_UPLOAD_TAGS - 1 }, () => randomUUID())];
const auth = vi.hoisted(() => ({ requireAuthSession: vi.fn(), logAdminAction: vi.fn() }));
vi.mock('../server/utils/adminAuth', () => auth);
vi.mock('../server/utils/adminLog', () => auth);
vi.mock('../server/utils/rateLimit', () => ({ rateLimit: vi.fn(), RATE_LIMITS: { mutation: {} } }));

it('accepts built-in and custom tags up to the upload limit', () => {
  expect(torrentTagIdsSchema.parse(ids)).toEqual(ids);
  expect(torrentTagIdsSchema.parse([])).toEqual([]);
  for (const invalid of [[...ids, randomUUID()], [''], [null], 'tag-1080p']) {
    expect(torrentTagIdsSchema.safeParse(invalid).success).toBe(false);
  }
});

it.skipIf(!url)('edits tags and metadata together, preserving tags on unrelated changes', async () => {
  const scoped = new URL(url!);
  expect(['localhost', '127.0.0.1']).toContain(scoped.hostname);
  const namespace = 'torrent_tags_' + randomUUID().replaceAll('-', '');
  const sql = postgres(url!, { max: 1, onnotice: () => {} });
  let close: (() => Promise<void>) | undefined;
  vi.stubGlobal('defineEventHandler', (handler: unknown) => handler);
  vi.stubGlobal('createError', (error: unknown) => error);
  vi.stubGlobal('requireAuthSession', auth.requireAuthSession);
  vi.stubGlobal('readBody', (event: { body: unknown }) => event.body);
  vi.stubGlobal('getRouterParam', () => hash);
  try {
    await sql.unsafe('create schema ' + namespace);
    await sql.unsafe('set search_path to ' + namespace);
    await sql.unsafe(`
      create table panic_state (is_encrypted boolean);
      create table categories (id text primary key, name text, slug text, parent_id text, newznab_id int, created_at timestamp);
      create table torrents (id text primary key, info_hash text, name text, uploader_id text, category_id text,
        description text, imdb_id text, tmdb_id int, tvdb_id int, download_role_ids text[]);
      create table tags (id text primary key, name text, slug text, color text, created_at timestamp);
      create table torrent_tags (torrent_id text references torrents, tag_id text references tags, created_at timestamp);`);
    await sql`insert into torrents (id, info_hash, name, uploader_id) values ('t', ${hash}, 'Original', 'owner')`;
    await sql`insert into tags (id) select unnest(${ids}::text[])`;
    scoped.searchParams.set('options', '-c search_path=' + namespace);
    vi.stubEnv('DATABASE_URL', scoped.toString());
    close = (await import('../server/db')).closeDatabase;
    const patch = (await import('../server/api/torrents/[hash]/index.patch')).default;
    const put = (await import('../server/api/torrents/[hash]/tags.put')).default;
    const edit = (body: object) => patch({ body } as never);
    const attached = async () => (await sql`select tag_id from torrent_tags`).map(row => row.tag_id).sort();

    auth.requireAuthSession.mockResolvedValue({ user: { id: 'other' } });
    await expect(edit({ tagIds: ids })).rejects.toMatchObject({ statusCode: 403 });
    auth.requireAuthSession.mockResolvedValue({ user: { id: 'owner' } });
    await edit({ tagIds: ids });
    expect(await attached()).toEqual([...ids].sort());
    await edit({ name: 'Updated' });
    expect(await attached()).toHaveLength(MAX_UPLOAD_TAGS);
    await expect(edit({ tagIds: ['missing'], name: 'Rollback' })).rejects.toMatchObject({ statusCode: 409 });
    expect(await sql`select name from torrents`).toEqual([{ name: 'Updated' }]);
    expect(await attached()).toHaveLength(MAX_UPLOAD_TAGS);
    await edit({ tagIds: [ids[0], ids[0]], description: 'Tagged' });
    expect(await attached()).toEqual([ids[0]]);
    await edit({ tagIds: [] });
    expect(await attached()).toEqual([]);

    auth.requireAuthSession.mockResolvedValue({ user: { id: 'staff', isModerator: true } });
    await edit({ tagIds: [ids[1]] });
    expect(auth.logAdminAction).toHaveBeenCalledWith(expect.anything(), expect.anything(),
      expect.objectContaining({ metadata: { uploaderId: 'owner', fields: ['tagIds'] } }));
    await put({ body: { tagIds: ids } } as never);
    expect(await attached()).toEqual([...ids].sort());
  } finally {
    await close?.();
    await sql.unsafe('drop schema if exists ' + namespace + ' cascade');
    await sql.end();
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  }
});
