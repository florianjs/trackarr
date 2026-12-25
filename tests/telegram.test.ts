import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ settings: new Map<string, string>(), rows: [] as unknown[] }));
vi.mock('../server/db', () => {
  const chain: Record<string, unknown> = {};
  for (const key of ['select', 'from', 'leftJoin', 'where', 'orderBy']) chain[key] = () => chain;
  chain.limit = async () => mocks.rows;
  return { db: chain, schema: { torrents: {}, categories: {} } };
});
vi.mock('drizzle-orm', () => ({ and: vi.fn(), asc: vi.fn(), eq: vi.fn(), sql: vi.fn(() => ({})) }));
vi.mock('../server/utils/settings', () => ({
  SETTINGS_KEYS: { TELEGRAM: 'telegram', TELEGRAM_STATE: 'telegram_state' },
  getSettingFresh: async (key: string) => mocks.settings.get(key) ?? null,
  setSetting: async (key: string, value: string) => { mocks.settings.set(key, value); },
}));

import { getTelegramState, postNewTorrents, sendTelegram, setTelegram } from '../server/utils/telegram';
import { parseTelegram, telegramSchema, telegramText } from '../shared/utils/telegram';

const TOKEN = '123456:secret-token';
const on = { enabled: true, channel: '@my_channel', description: true };
const torrent = (id: string) => ({
  id, at: `2026-12-25 10:00:0${id}`, name: `Name ${id}`, size: 1536, category: 'Movies',
  description: 'A story. https://tracker.example/x magnet:?xt=urn:btih:abc', uploaderId: 'u1', infoHash: 'f'.repeat(40),
});
const answer = (status: number, body: unknown) => new Response(JSON.stringify(body), { status });
const send = vi.fn();

beforeEach(() => {
  mocks.settings.clear();
  mocks.rows = [];
  send.mockReset().mockImplementation(async () => answer(200, { ok: true }));
  vi.stubGlobal('fetch', send);
  vi.stubEnv('TELEGRAM_BOT_TOKEN', TOKEN);
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe('settings', () => {
  it('accepts a public name or a private id only', () => {
    for (const channel of ['@my_channel', '-1001234567890']) expect(telegramSchema.safeParse({ ...on, channel }).success).toBe(true);
    for (const channel of ['', 'my_channel', '@a', '12345', '@x/../y', 'https://t.me/x']) {
      expect(telegramSchema.safeParse({ ...on, channel }).success).toBe(false);
    }
    expect(parseTelegram('broken').enabled).toBe(false);
  });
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
  const now = Date.now();
  expect(await postNewTorrents(now)).toBe(1);
  expect(await getTelegramState()).toMatchObject({ id: '1', error: 'Telegram answered 429: Too Many Requests', pauseUntil: now + 30_000 });
  expect(await postNewTorrents(now + 10_000)).toBe(0);
  expect(send).toHaveBeenCalledTimes(2);
  mocks.rows = [torrent('2'), torrent('3')];
  expect(await postNewTorrents(now + 31_000)).toBe(2);
  expect(await getTelegramState()).toMatchObject({ id: '3', error: null });
});

it('starts from now when turned on or moved, not on any other change', async () => {
  await setTelegram(on);
  mocks.rows = [torrent('1')];
  await postNewTorrents();
  await setTelegram({ ...on, description: false });
  expect((await getTelegramState())?.id).toBe('1');
  await setTelegram({ ...on, channel: '@other_channel' });
  expect((await getTelegramState())?.id).toBe('');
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
