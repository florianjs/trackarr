import { drizzle } from 'drizzle-orm/postgres-js';
import postgres from 'postgres';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { decryptJsonOrKeep, deriveKey, encrypt, encryptJson, generateSalt } from '../server/utils/panic';
import { NewerPanicData, refuseNewerPanicData } from '../server/utils/panicNewer';

const url = process.env.ARTWORK_TEST_DATABASE_URL;

describe.skipIf(!url)('restore on a database encrypted by a newer version', () => {
  const namespace = 'panic_test_' + crypto.randomUUID().replaceAll('-', '');
  let client: ReturnType<typeof postgres>;
  let key: Buffer;
  const check = () => drizzle(client).transaction(tx => refuseNewerPanicData(tx));

  beforeAll(async () => {
    expect(['localhost', '127.0.0.1']).toContain(new URL(url!).hostname);
    client = postgres(url!, { max: 1, onnotice: () => {} });
    await client.unsafe('create schema ' + namespace);
    await client.unsafe('set search_path to ' + namespace);
    key = await deriveKey('panic password for tests', Buffer.from(generateSalt(), 'base64'));
  });
  beforeEach(async () => {
    await client.unsafe('drop table if exists site_plugins, site_pages, poll_votes');
  });
  afterAll(async () => {
    await client?.unsafe('drop schema if exists ' + namespace + ' cascade');
    await client?.end();
  });
  const create = () => client.unsafe(`
    create table site_plugins (id text primary key, config jsonb not null);
    create table site_pages (id text primary key, draft jsonb not null, published jsonb);
    create table poll_votes (user_id text primary key, choice text not null);
  `);

  it('has nothing to refuse without the newer tables', async () => {
    await expect(check()).resolves.toBeUndefined();
  });

  it('accepts newer tables in clear, as after a rollback', async () => {
    await create();
    await client`insert into site_plugins values ('polls', ${JSON.stringify({ id: 'polls', question: 'a:b:c' })}::text::jsonb)`;
    await client`insert into site_pages values ('one', ${JSON.stringify({ slug: 'cinema' })}::text::jsonb, null)`;
    await client`insert into poll_votes values ('member', '3')`;
    await expect(check()).resolves.toBeUndefined();
  });

  it.each(['site_plugins', 'draft', 'published', 'poll_votes'])('refuses while %s is encrypted', async target => {
    await create();
    const sealed = JSON.stringify(encryptJson({ slug: 'cinema' }, key));
    const clear = JSON.stringify({ slug: 'cinema' });
    if (target === 'site_plugins') await client`insert into site_plugins values ('polls', ${sealed}::text::jsonb)`;
    else if (target === 'poll_votes') await client`insert into poll_votes values ('member', ${encrypt('3', key)})`;
    else await client`insert into site_pages values ('one', ${target === 'draft' ? sealed : clear}::text::jsonb, ${target === 'published' ? sealed : clear}::text::jsonb)`;
    await expect(check()).rejects.toBeInstanceOf(NewerPanicData);
  });

  it('accepts the same rows once a newer version has decrypted them', async () => {
    await create();
    const sealed = encryptJson({ slug: 'cinema' }, key);
    await client`insert into site_pages values ('one', ${JSON.stringify(decryptJsonOrKeep(sealed, key))}::text::jsonb, null)`;
    await expect(check()).resolves.toBeUndefined();
  });
});
