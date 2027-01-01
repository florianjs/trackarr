import { randomUUID } from 'node:crypto';
import postgres from 'postgres';
import { expect, it, vi } from 'vitest';

const url = process.env.PAGES_TEST_DATABASE_URL;
vi.mock('../server/utils/settings', () => ({ getBonusSettings: async () => ({ enabled: true }) }));
vi.mock('../server/utils/rateLimit', () => ({ rateLimit: vi.fn(), RATE_LIMITS: { mutation: {} } }));

it.skipIf(!url)('renames the buyer once per payment, with free changes for admins', async () => {
  const scoped = new URL(url!);
  expect(['localhost', '127.0.0.1']).toContain(scoped.hostname);
  const namespace = 'shop_rename_' + randomUUID().replaceAll('-', '');
  const sql = postgres(url!, { max: 1, onnotice: () => {} });
  let close: (() => Promise<void>) | undefined;
  const itemId = randomUUID();
  const setSession = vi.fn();
  vi.stubGlobal('defineEventHandler', (handler: unknown) => handler);
  vi.stubGlobal('createError', (error: unknown) => error);
  vi.stubGlobal('readBody', (event: { body: unknown }) => event.body);
  vi.stubGlobal('requireAuthSession', (event: { id: string }) => ({ user: { id: event.id, isAdmin: event.id === 'a' } }));
  vi.stubGlobal('setUserSession', setSession);
  try {
    await sql.unsafe('create schema ' + namespace);
    await sql.unsafe('set search_path to ' + namespace);
    await sql.unsafe(`
      create table users (id text primary key, username text unique, bonus_points float8, can_use_gif_avatar boolean default false);
      create table shop_items (id text primary key, name text, description text, type text, price int,
        value bigint default 0, is_active boolean default true, sort_order int, created_at timestamp);
      create table bonus_transactions (id text primary key, user_id text, amount float8, type text,
        description text, ref_id text, created_at timestamp);
      create table admin_actions (id text primary key, created_at timestamp, actor_id text, actor_role text,
        action text, target_type text, target_id text, summary text, ip_hash text, metadata jsonb);
      insert into users values ('a', 'Alice', 0), ('b', 'Bob', 150), ('c', 'Chris', 100), ('d', 'Dan', 5)`);
    await sql`insert into shop_items (id, name, type, price) values (${itemId}, 'Rename', 'username_change', 50)`;
    scoped.searchParams.set('options', '-c search_path=' + namespace);
    vi.stubEnv('DATABASE_URL', scoped.toString());
    close = (await import('../server/db')).closeDatabase;
    const purchase = (await import('../server/api/shop/purchase.post')).default;
    const items = (await import('../server/api/shop/items.get')).default;
    const buy = (id: string, username?: string, price = 50) =>
      purchase({ id, body: { itemId, username, price } } as never);

    expect(await items({ id: 'b' } as never)).toMatchObject([{ price: 50 }]);
    expect(await items({ id: 'a' } as never)).toMatchObject([{ price: 0 }]);
    for (const name of [undefined, 'ab', 'bad name', 'support', ' Bob ']) {
      await expect(buy('b', name)).rejects.toMatchObject({ statusCode: 400 });
    }
    await expect(buy('b', 'ALICE')).rejects.toMatchObject({ statusCode: 409 });
    await expect(buy('b', 'NewName', 0)).rejects.toMatchObject({ statusCode: 412 });
    await expect(buy('d', 'NewName')).rejects.toMatchObject({ statusCode: 400 });
    expect(setSession).not.toHaveBeenCalled();
    expect(await sql`select * from bonus_transactions`).toHaveLength(0);

    expect(await buy('a', 'NewAdminName', 0)).toMatchObject({ points: 0 });
    expect(await sql`select * from bonus_transactions`).toHaveLength(0);
    expect(await buy('b', ' NewName ')).toMatchObject({ points: 100 });
    expect(setSession).toHaveBeenLastCalledWith(expect.anything(), expect.objectContaining({
      user: expect.objectContaining({ id: 'b', username: 'NewName' }),
    }));
    expect(await sql`select user_id, amount from bonus_transactions`).toEqual([{ user_id: 'b', amount: -50 }]);

    const results = await Promise.allSettled([buy('b', 'River'), buy('c', 'RIVER')]);
    expect(results.filter(r => r.status === 'fulfilled')).toHaveLength(1);
    expect(results.find(r => r.status === 'rejected')).toMatchObject({ reason: { statusCode: 409 } });
    expect(await sql`select id from users where lower(username) = 'river'`).toHaveLength(1);
    expect(await sql`select * from bonus_transactions`).toHaveLength(2);
    expect(await sql`select * from admin_actions`).toHaveLength(3);

    // A failure after the debit and rename must roll back both.
    await sql`alter table admin_actions add constraint reject_new check (false) not valid`;
    await expect(buy('b', 'Failed')).rejects.toThrow();
    expect(await sql`select id from users where username = 'Failed'`).toHaveLength(0);
    expect(await sql`select sum(bonus_points) as balance from users`).toEqual([{ balance: 155 }]);
    expect(await sql`select * from bonus_transactions`).toHaveLength(2);
    expect(setSession).toHaveBeenCalledTimes(3);
  } finally {
    await close?.();
    await sql.unsafe('drop schema if exists ' + namespace + ' cascade');
    await sql.end();
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  }
});
