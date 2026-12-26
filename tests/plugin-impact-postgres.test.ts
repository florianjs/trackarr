import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import postgres from 'postgres';
import { expect, it, vi } from 'vitest';
import { DEFAULT_APPEARANCE } from '../shared/utils/appearance';

const url = process.env.PAGES_TEST_DATABASE_URL;

it.skipIf(!url)('lists only what members see, and counts accounts still waiting', async () => {
  const scoped = new URL(url!);
  expect(['localhost', '127.0.0.1']).toContain(scoped.hostname);
  const namespace = 'impact_test_' + randomUUID().replaceAll('-', '');
  const sql = postgres(url!, { max: 1, onnotice: () => {} });
  let close: (() => Promise<void>) | undefined;
  try {
    await sql.unsafe('create schema ' + namespace);
    await sql.unsafe('set search_path to ' + namespace);
    await sql.unsafe(await readFile(new URL('../server/db/migrations/0062_site_pages.sql', import.meta.url), 'utf8'));
    await sql`create table settings (key text primary key, value text not null, updated_at timestamp default now())`;
    await sql`create table users (id text primary key, reserved_until bigint)`;
    scoped.searchParams.set('options', '-c search_path=' + namespace);
    vi.stubEnv('DATABASE_URL', scoped.toString());
    vi.stubGlobal('createError', (error: unknown) => error);
    close = (await import('../server/db')).closeDatabase;
    const { pluginImpact } = await import('../server/utils/pluginImpact');

    const block = (type: string, when?: object) => ({ id: randomUUID(), type, half: false, screens: 'all', titles: {}, when });
    const add = async (slug: string, blocks: object[], { published = true, archived = false } = {}) => {
      const page = JSON.stringify({ slug, titles: { en: slug }, labels: {}, fallback: 'en', menu: true, audience: 'member', blocks });
      await sql`insert into site_pages (id, revision, draft, published, archived)
        values (${randomUUID()}, 1, ${page}::text::jsonb, ${published ? page : null}::text::jsonb, ${archived})`;
    };
    await add('vote', [block('polls'), block('quests')]);
    await add('conditional', [block('quests', { plugin: { id: 'polls', on: true } })]);
    await add('other', [block('quests')]);
    await add('draft', [block('polls')], { published: false });
    await add('archived', [block('polls')], { archived: true });

    const names = async (id: Parameters<typeof pluginImpact>[0]) => (await pluginImpact(id)).pages.map(page => page.slug).sort();
    expect(await names('polls')).toEqual(['conditional', 'vote']);
    expect(await names('quests')).toEqual(['conditional', 'other', 'vote']);
    expect(await names('countdown')).toEqual([]);
    expect((await pluginImpact('polls')).home).toBe(false);

    const sections = [{ id: 'latest', visible: true }, { id: 'polls', visible: true }, { id: 'countdown', visible: false }];
    await sql`insert into settings (key, value) values ('appearance',
      ${JSON.stringify({ ...DEFAULT_APPEARANCE, home: { ...DEFAULT_APPEARANCE.home, sections } })})`;
    expect((await pluginImpact('polls')).home).toBe(true);
    expect((await pluginImpact('countdown')).home).toBe(false);

    const now = Date.now();
    await sql`insert into users values ('a', ${now + 60_000}), ('b', ${now + 90_000}), ('opened', ${now - 1000}), ('member', null)`;
    expect(await pluginImpact('launch')).toEqual({ home: false, pages: [], pending: 2 });
  } finally {
    await close?.();
    await sql.unsafe(`drop schema if exists ${namespace} cascade`);
    await sql.end();
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  }
});
