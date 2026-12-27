import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ settings: new Map<string, string>(), rows: [] as { id: string }[], posted: [] as string[], panic: false, failWrite: '' }));
vi.mock('../server/db', () => {
  const chain: Record<string, unknown> = {};
  for (const key of ['select', 'from', 'leftJoin', 'where', 'orderBy']) chain[key] = () => chain;
  const panicTable = { panic: true };
  chain.from = (table: unknown) => (table === panicTable
    ? { limit: async () => [{ isEncrypted: mocks.panic }] } : chain);
  chain.limit = async (count: number) => mocks.rows.filter(({ id }) => !mocks.posted.includes(id)).slice(0, count);
  chain.execute = vi.fn();
  chain.transaction = async (run: (tx: unknown) => Promise<void>) => {
    const before = new Map(mocks.settings);
    try { return await run(chain); } catch (error) { mocks.settings = before; throw error; }
  };
  return { db: chain, schema: { torrents: {}, categories: {}, panicState: panicTable } };
});
vi.mock('drizzle-orm', () => ({ and: vi.fn(), asc: vi.fn(), eq: vi.fn(), notInArray: (_column: unknown, ids: string[]) => { mocks.posted = ids; }, sql: vi.fn(() => ({})) }));
vi.mock('../server/utils/settings', () => ({
  SETTINGS_KEYS: { TELEGRAM: 'telegram', TELEGRAM_STATE: 'telegram_state' },
  getSettingRow: async (key: string) => mocks.settings.has(key) ? { value: mocks.settings.get(key), updatedAt: new Date(0) } : undefined,
  getSettingFresh: async (key: string) => mocks.settings.get(key) ?? null,
  setSetting: async (key: string, value: string) => {
    if (mocks.failWrite === key) throw new Error('write failed');
    mocks.settings.set(key, value);
  },
  replaceSetting: async (key: string, previous: string, value: string) => {
    if (mocks.settings.get(key) !== previous) return false;
    mocks.settings.set(key, value);
    return true;
  },
}));

import { claimOwned, renewClaim, type OwnedClaimStore } from '../server/redis/claim';
import { getTelegram, getTelegramState, postNewTorrents, sendTelegram, setTelegram, telegramBlocked } from '../server/utils/telegram';
import { afterPosting, freshState, parseTelegram, readFrom, telegramSchema, telegramSetupReason, telegramText } from '../shared/utils/telegram';

const TOKEN = '123456:secret-token';
const on = { enabled: true, channel: '@my_channel', description: true };
const torrent = (id: string) => ({
  // After the bot was turned on, whatever the day of the test
  id, at: `2100-01-01 10:00:0${id}`, name: `Name ${id}`, size: 1536, category: 'Movies',
  description: 'A story. https://tracker.example/x magnet:?xt=urn:btih:abc', uploaderId: 'u1', infoHash: 'f'.repeat(40),
});
const postedIds = async () => (await getTelegramState())?.posted.map(({ id }) => id);
const answer = (status: number, body: unknown) => new Response(JSON.stringify(body), { status });
const send = vi.fn();

beforeEach(() => {
  mocks.settings.clear();
  mocks.rows = [];
  mocks.panic = false;
  mocks.failWrite = '';
  send.mockReset().mockImplementation(async () => answer(200, { ok: true }));
  vi.stubGlobal('fetch', send);
  vi.stubGlobal('createError', (input: object) => Object.assign(new Error(), input));
  vi.stubEnv('TELEGRAM_BOT_TOKEN', TOKEN);
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe('settings', () => {
  it('reports the same missing prerequisite even when posting is disabled', () => {
    expect(telegramSetupReason('@fixture_channel', true, false)).toBeUndefined();
    expect(telegramSetupReason('', true, false)).toBe('channel');
    expect(telegramSetupReason('@fixture_channel', false, false)).toBe('token');
    expect(telegramSetupReason('@fixture_channel', false, true)).toBe('demo');
  });
  it('accepts a public name or a private id only', () => {
    for (const channel of ['@my_channel', '-1001234567890']) expect(telegramSchema.safeParse({ ...on, channel }).success).toBe(true);
    for (const channel of ['', 'my_channel', '@a', '12345', '@x/../y', 'https://t.me/x']) {
      expect(telegramSchema.safeParse({ ...on, channel }).success).toBe(false);
    }
    expect(parseTelegram('broken').enabled).toBe(false);
  });
});

it('requires a current channel and token, preserving the channel and description across a pause', async () => {
  await expect(setTelegram({ enabled: true, expectedVersion: '' })).rejects.toMatchObject({ statusCode: 409 });
  await setTelegram({ ...on, description: false });
  await expect(setTelegram({ enabled: false, expectedVersion: '' })).rejects.toMatchObject({ statusCode: 409 });
  const expectedVersion = new Date(0).toISOString();
  vi.stubEnv('TELEGRAM_BOT_TOKEN', '');
  await setTelegram({ enabled: false, expectedVersion });
  await expect(setTelegram({ enabled: true, expectedVersion })).rejects.toMatchObject({ statusCode: 409 });
  vi.stubEnv('TELEGRAM_BOT_TOKEN', TOKEN);
  await setTelegram({ enabled: true, expectedVersion });
  expect(await getTelegram()).toEqual({ ...on, description: false });
  expect(send).not.toHaveBeenCalled();
});

it('sends nothing that identifies the site or the uploader', async () => {
  await setTelegram(on);
  mocks.rows = [torrent('1')];
  expect(await postNewTorrents()).toBe(1);
  const { text, chat_id } = JSON.parse(send.mock.calls[0]![1].body);
  expect(chat_id).toBe('@my_channel');
  expect(text).toBe('Name 1\nMovies · 1.50 KiB\n\nA story.');
  expect(telegramText({ name: 'N', category: null, size: 5, excerpt: '' })).toBe('N\n5 B');
});

it('continues at the torrent that failed, and waits when asked to', async () => {
  await setTelegram(on);
  mocks.rows = [torrent('1'), torrent('2'), torrent('3')];
  send.mockImplementationOnce(async () => answer(200, {}))
    .mockImplementationOnce(async () => answer(429, { description: 'Too Many Requests', parameters: { retry_after: 30 } }));
  let now = Date.now();
  const run = () => postNewTorrents(undefined, () => now);
  expect(await run()).toBe(1);
  expect(await getTelegramState()).toMatchObject({ error: 'Telegram answered 429: Too Many Requests', pauseUntil: now + 30_000 });
  expect(await postedIds()).toEqual(['1']);
  now += 10_000;
  expect(await run()).toBe(0);
  expect(send).toHaveBeenCalledTimes(2);
  mocks.rows = [torrent('2'), torrent('3')];
  now += 21_000;
  expect(await run()).toBe(2);
  expect(await getTelegramState()).toMatchObject({ error: null });
  expect(await postedIds()).toEqual(['1', '2', '3']);
});

it('starts from now when turned on or moved, not on any other change', async () => {
  await setTelegram(on);
  mocks.rows = [torrent('1')];
  await postNewTorrents();
  await setTelegram({ ...on, description: false });
  expect(await postedIds()).toEqual(['1']);
  await setTelegram({ ...on, channel: '@other_channel' });
  expect(await postedIds()).toEqual([]);
});

it('stays silent when off or without a token, and never shows the token', async () => {
  mocks.rows = [torrent('1')];
  expect(await postNewTorrents()).toBe(0);
  await setTelegram(on);
  vi.stubEnv('TELEGRAM_BOT_TOKEN', '');
  expect(await postNewTorrents()).toBe(0);
  expect(send).not.toHaveBeenCalled();
  vi.stubEnv('TELEGRAM_BOT_TOKEN', TOKEN);
  send.mockRejectedValueOnce(new Error(`fetch https://api.telegram.org/bot${TOKEN}/sendMessage`));
  expect(JSON.stringify(await sendTelegram('@my_channel', 'x'))).not.toContain(TOKEN);
  send.mockImplementationOnce(async () => answer(404, { description: `no bot${TOKEN}` }));
  expect(JSON.stringify(await sendTelegram('@my_channel', 'x'))).not.toContain(TOKEN);
});

it('waits as long as Telegram asks', async () => {
  send.mockImplementationOnce(async () => answer(429, { parameters: { retry_after: 7200 } }));
  expect((await sendTelegram('@my_channel', 'x')).retryAfter).toBe(7200);
});

describe('a torrent saved after a more recent one was posted', () => {
  const now = new Date('2026-12-25T12:00:00Z');
  const start = freshState(new Date('2026-12-25T09:55:00Z'));

  it('is still read, and nothing is read twice', () => {
    const recent = afterPosting(start, { id: 'recent', at: '2026-12-25 10:20:00.5' }, now);
    expect(readFrom(recent)).toBe('2026-12-25 10:10:00.500');
    const late = afterPosting(recent, { id: 'late', at: '2026-12-25 10:12:00' }, now);
    // The late one does not move the reading back
    expect(late.at).toBe(recent.at);
    expect(late.posted.map(({ id }) => id)).toEqual(['recent', 'late']);
    // Forgotten once too old to be read again
    const next = afterPosting(late, { id: 'next', at: '2026-12-25 10:25:00' }, now);
    expect(next.posted.map(({ id }) => id)).toEqual(['recent', 'next']);
  });

  it('never goes back before the bot was turned on', () => {
    expect(readFrom(start)).toBe(start.since);
    expect(readFrom(afterPosting(start, { id: 'a', at: '2026-12-25 09:56:00' }, now))).toBe(start.since);
  });
});

describe('while a run is posting', () => {
  // What happens elsewhere while Telegram answers the first message
  const during = (change: () => unknown) => send.mockImplementationOnce(async () => {
    vi.advanceTimersByTime(1000);
    await change();
    return answer(200, {});
  });
  beforeEach(async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    await setTelegram(on);
    mocks.rows = [torrent('1'), torrent('2'), torrent('3')];
  });
  afterEach(() => { vi.useRealTimers(); });

  it('stops when panic mode is turned on', async () => {
    during(() => { mocks.panic = true; });
    expect(await postNewTorrents()).toBe(1);
    expect(send).toHaveBeenCalledTimes(1);
    expect(await telegramBlocked()).toMatch(/panic/);
  });

  it('stops when the bot is turned off', async () => {
    during(() => setTelegram({ ...on, enabled: false }));
    await postNewTorrents();
    expect(send).toHaveBeenCalledTimes(1);
  });

  it('stops when the bot is turned off and on again', async () => {
    during(async () => { await setTelegram({ ...on, enabled: false }); await setTelegram(on); });
    await postNewTorrents();
    expect(send).toHaveBeenCalledTimes(1);
    expect(await postedIds()).toEqual([]);
  });

  it('never announces a torrent removed meanwhile', async () => {
    during(() => { mocks.rows = [torrent('1'), torrent('3')]; });
    expect(await postNewTorrents()).toBe(2);
    expect(send.mock.calls.map(([, { body }]) => JSON.parse(body).text.split('\n')[0])).toEqual(['Name 1', 'Name 3']);
  });

  it('leaves the start of a new channel alone', async () => {
    during(() => setTelegram({ ...on, channel: '@other_channel' }));
    await postNewTorrents();
    expect(send).toHaveBeenCalledTimes(1);
    expect(await getTelegramState()).toMatchObject({ posted: [], sentAt: null });
    // The same when that message is refused
    await setTelegram(on);
    send.mockImplementationOnce(async () => {
      vi.advanceTimersByTime(1000);
      await setTelegram({ ...on, channel: '@third_channel' });
      return answer(429, { parameters: { retry_after: 30 } });
    });
    await postNewTorrents();
    expect(await getTelegramState()).toMatchObject({ posted: [], error: null, pauseUntil: 0 });
  });

  it('stops when another node took over', async () => {
    const keep = vi.fn().mockResolvedValueOnce(true).mockResolvedValue(false);
    expect(await postNewTorrents(keep)).toBe(1);
    expect(send).toHaveBeenCalledTimes(1);
  });

  it('counts the wait from the refusal, not from the start of the run', async () => {
    let now = Date.now();
    const started = now;
    send.mockImplementationOnce(async () => {
      now += 50_000;
      return answer(429, { parameters: { retry_after: 30 } });
    });
    await postNewTorrents(undefined, () => now);
    expect((await getTelegramState())?.pauseUntil).toBe(started + 80_000);
  });
});

it('changes the channel and its start together, or not at all', async () => {
  await setTelegram(on);
  mocks.rows = [torrent('1')];
  await postNewTorrents();
  mocks.failWrite = 'telegram';
  await expect(setTelegram({ ...on, channel: '@other_channel' })).rejects.toThrow();
  expect((await getTelegram()).channel).toBe('@my_channel');
  expect(await postedIds()).toEqual(['1']);
});

it('posts nothing on a demo site', async () => {
  expect(await telegramBlocked()).toBeNull();
  vi.stubEnv('TRACKARR_DEMO', 'true');
  expect(await telegramBlocked()).toMatch(/demo/);
});

it('renews a claim only for its owner', async () => {
  const held = new Map<string, string>();
  const store: OwnedClaimStore = {
    set: async (key, value) => (held.has(key) ? null : (held.set(key, value), 'OK')),
    eval: async (_script, _keys, key, token) => (held.get(key!) === token ? 1 : 0),
  };
  expect(await claimOwned(store, 'k', 1000, 'a')).toBe('a');
  expect(await renewClaim(store, 'k', 'a', 1000)).toBe(true);
  held.set('k', 'b');
  expect(await renewClaim(store, 'k', 'a', 1000)).toBe(false);
});
