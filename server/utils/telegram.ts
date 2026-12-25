import { and, asc, eq, sql } from 'drizzle-orm';
import { db, schema } from '../db';
import { releaseExcerpt } from '../../shared/utils/homeExcerpt';
import {
  freshState,
  parseTelegram,
  parseTelegramState,
  telegramText,
  type TelegramConfig,
  type TelegramState,
} from '../../shared/utils/telegram';
import { readSecret } from './secrets';
import { getSettingFresh, setSetting, SETTINGS_KEYS } from './settings';

const TIMEOUT_MS = 8000;
// Telegram accepts about 20 messages a minute in one channel
const PER_RUN = 10;
// Older than this after an outage: no longer news
const MAX_AGE = '24 hours';
// An upload still being committed may carry an earlier date than one already
// posted. Wait a little, so that it is not skipped.
const SETTLE = '15 seconds';

// TELEGRAM_API_URL: tests point it at a local stand-in
const apiBase = () => process.env.TELEGRAM_API_URL || 'https://api.telegram.org';
export const telegramToken = () => readSecret('TELEGRAM_BOT_TOKEN', '');

export const getTelegram = async (): Promise<TelegramConfig> =>
  parseTelegram(await getSettingFresh(SETTINGS_KEYS.TELEGRAM));
export const getTelegramState = async (): Promise<TelegramState | null> =>
  parseTelegramState(await getSettingFresh(SETTINGS_KEYS.TELEGRAM_STATE));
const saveState = (state: TelegramState) => setSetting(SETTINGS_KEYS.TELEGRAM_STATE, JSON.stringify(state));

export async function setTelegram(config: TelegramConfig): Promise<void> {
  const before = await getTelegram();
  // Turned on, or another channel: start from now
  if (config.enabled && (!before.enabled || before.channel !== config.channel)) await saveState(freshState());
  await setSetting(SETTINGS_KEYS.TELEGRAM, JSON.stringify(config));
}

export interface SendResult {
  ok: boolean;
  /** Safe to show and log: never holds the request address, which contains the token */
  error: string | null;
  retryAfter: number;
}

export async function sendTelegram(channel: string, text: string): Promise<SendResult> {
  const token = telegramToken();
  if (!token) return { ok: false, error: 'TELEGRAM_BOT_TOKEN is not set', retryAfter: 0 };
  let res: Response;
  try {
    res = await fetch(`${apiBase()}/bot${token}/sendMessage`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      // Plain text: a torrent name cannot break or fake any formatting
      body: JSON.stringify({ chat_id: channel, text, link_preview_options: { is_disabled: true } }),
      redirect: 'error',
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
  } catch {
    return { ok: false, error: 'Telegram is unreachable', retryAfter: 0 };
  }
  if (res.ok) return { ok: true, error: null, retryAfter: 0 };
  const body = await res.json().catch(() => null) as { description?: unknown; parameters?: { retry_after?: unknown } } | null;
  const reason = typeof body?.description === 'string' ? body.description.replaceAll(token, '***').slice(0, 200) : '';
  const wait = Number(body?.parameters?.retry_after);
  return {
    ok: false,
    error: `Telegram answered ${res.status}${reason && `: ${reason}`}`,
    retryAfter: Number.isFinite(wait) && wait > 0 ? Math.min(wait, 3600) : 0,
  };
}

/** Torrents visible to members since the last one posted, oldest first */
function newTorrents(state: TelegramState) {
  const { torrents: t, categories } = schema;
  const published = sql`date_trunc('milliseconds', coalesce(${t.approvedAt}, ${t.createdAt}))`;
  return db
    .select({
      id: t.id, at: sql<string>`${published}::text`, name: t.name, size: t.size,
      description: t.description, category: categories.name,
    })
    .from(t)
    .leftJoin(categories, eq(categories.id, t.categoryId))
    .where(and(
      eq(t.isActive, true), eq(t.isApproved, true),
      sql`(${published}, ${t.id}) > (${state.at}::timestamp, ${state.id})`,
      sql`${published} > now()::timestamp - ${MAX_AGE}::interval`,
      sql`${published} <= now()::timestamp - ${SETTLE}::interval`
    ))
    .orderBy(asc(published), asc(t.id))
    .limit(PER_RUN);
}

/**
 * Post what was published since the last run. Progress is saved after each
 * message: a failure stops the run, and the next one starts at that torrent.
 */
export async function postNewTorrents(now = Date.now()): Promise<number> {
  const config = await getTelegram();
  if (!config.enabled || !telegramToken()) return 0;
  let state = await getTelegramState();
  if (!state) {
    await saveState(freshState(new Date(now)));
    return 0;
  }
  if (state.pauseUntil > now) return 0;

  let sent = 0;
  for (const torrent of await newTorrents(state)) {
    const result = await sendTelegram(config.channel, telegramText({
      ...torrent, excerpt: config.description ? releaseExcerpt(torrent.description) : '',
    }));
    if (!result.ok) {
      const pauseUntil = result.retryAfter ? now + result.retryAfter * 1000 : 0;
      if (result.error !== state.error || pauseUntil) await saveState({ ...state, error: result.error, pauseUntil });
      break;
    }
    state = { at: torrent.at, id: torrent.id, sentAt: new Date().toISOString(), error: null, pauseUntil: 0 };
    await saveState(state);
    sent++;
  }
  return sent;
}
