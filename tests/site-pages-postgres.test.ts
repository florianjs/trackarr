import { readFile } from 'node:fs/promises';
import postgres from 'postgres';
import { expect, it, vi } from 'vitest';
import { pageTemplate } from '../app/utils/pageTemplates';
import { pageChange } from '../shared/utils/sitePages';

const url = process.env.PAGES_TEST_DATABASE_URL;

it.skipIf(!url)('publishes the menu and page atomically, reserving live and draft paths across writers', async () => {
  const scoped = new URL(url!);
  expect(['localhost', '127.0.0.1']).toContain(scoped.hostname);
  const namespace = 'pages_test_' + crypto.randomUUID().replaceAll('-', '');
  const sql = postgres(url!, { max: 1, onnotice: () => {} });
  let close: (() => Promise<void>) | undefined;
  try {
    await sql.unsafe('create schema ' + namespace);
    await sql.unsafe('set search_path to ' + namespace);
    await sql`create table panic_state (is_encrypted boolean)`;
    const migration = await readFile(new URL('../server/db/migrations/0062_site_pages.sql', import.meta.url), 'utf8');
    await sql.unsafe(migration);
    await sql.unsafe(migration);
    scoped.searchParams.set('options', '-c search_path=' + namespace);
    vi.stubEnv('DATABASE_URL', scoped.toString());
    vi.stubGlobal('createError', (error: unknown) => error);
    close = (await import('../server/db')).closeDatabase;
    const { savePage, pageMenu, publishedPage } = await import('../server/utils/sitePages');
    const reader = 'no-conditions-need-a-member';
    const draft = pageTemplate('cinema', 'fr', key => key);
    const create = () => savePage(pageChange.parse({ revision: 0, action: 'save', draft }));
    const saved = await create();
    const id = saved.id;
    expect(await pageMenu('admin')).toEqual([]);
    await expect(publishedPage('cinema', 'admin', reader)).rejects.toMatchObject({ statusCode: 404 });
    const publish = () => savePage(pageChange.parse({ id, revision: 1, action: 'publish', draft }));
    const race = await Promise.allSettled([publish(), publish()]);
    expect(race.filter(r => r.status === 'fulfilled')).toHaveLength(1);
    expect(race.find(r => r.status === 'rejected')?.reason).toMatchObject({ statusCode: 409 });

    const renamed = { ...draft, slug: 'films', audience: 'staff' };
    await savePage(pageChange.parse({ id, revision: 2, action: 'save', draft: renamed }));
    expect(await pageMenu('member')).toMatchObject([{ id, slug: 'cinema' }]);
    await expect(create()).rejects.toMatchObject({ statusCode: 409 });
    await expect(savePage(pageChange.parse({ revision: 0, action: 'save', draft: renamed }))).rejects.toMatchObject({ statusCode: 409 });
    await savePage(pageChange.parse({ id, revision: 3, action: 'publish', draft: renamed }));
    expect(await pageMenu('member')).toEqual([]);
    expect(await pageMenu('staff')).toMatchObject([{ id, slug: 'films' }]);
    await expect(publishedPage('films', 'member', reader)).rejects.toMatchObject({ statusCode: 404 });
    await expect(publishedPage('cinema', 'staff', reader)).rejects.toMatchObject({ statusCode: 404 });
    expect((await publishedPage('films', 'staff', reader)).slug).toBe('films');
    await savePage(pageChange.parse({ id, revision: 4, action: 'unpublish' }));
    expect(await pageMenu('staff')).toEqual([]);
    await savePage(pageChange.parse({ id, revision: 5, action: 'archive' }));
    await expect(savePage(pageChange.parse({ id, revision: 6, action: 'publish', draft }))).rejects.toMatchObject({ statusCode: 409 });
  } finally {
    await close?.();
    await sql.unsafe('drop schema if exists ' + namespace + ' cascade');
    await sql.end();
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
    vi.resetModules();
  }
}, 30_000);
