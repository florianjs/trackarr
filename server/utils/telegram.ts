import { and, asc, eq, notInArray, sql } from 'drizzle-orm';
import { db, schema } from '../db';
import { releaseExcerpt } from '../../shared/utils/homeExcerpt';
import {
  afterPosting,
  freshState,
  parseTelegram,
  parseTelegramState,
  readFrom,
  telegramSetupReason,
  telegramText,
  type TelegramConfig,
  type TelegramState,
} from '../../shared/utils/telegram';
import { isDemoMode } from './demo';
import { readSecret } from './secrets';
import { getSettingFresh, getSettingRow, type SettingsExecutor, replaceSetting, setSetting, SETTINGS_KEYS } from './settings';

const TIMEOUT_MS = 8000;
// Telegram accepts about 20 messages a minute in one channel
const PER_RUN = 10;
// Older than this after an outage: no longer news
const MAX_AGE = '24 hours';
// Uploads saved at about the same time are posted in the order of their dates
const SETTLE = '15 seconds';

// TELEGRAM_API_URL: tests point it at a local stand-in
const apiBase = () => process.env.TELEGRAM_API_URL || 'https://api.telegram.org';
export const telegramToken = () => readSecret('TELEGRAM_BOT_TOKEN', '');

export const getTelegram = async (): Promise<TelegramConfig> =>
  parseTelegram(await getSettingFresh(SETTINGS_KEYS.TELEGRAM));
export const getTelegramState = async (): Promise<TelegramState | null> =>
  parseTelegramState(await getSettingFresh(SETTINGS_KEYS.TELEGRAM_STATE));

export async function telegramSnapshot(executor: SettingsExecutor = db) {
  const row = await getSettingRow(SETTINGS_KEYS.TELEGRAM, executor);
  return { config: parseTelegram(row?.value ?? null), version: row?.updatedAt.toISOString() ?? '' };
}

type TelegramChange = (TelegramConfig & { expectedVersion?: string }) | { enabled: boolean; expectedVersion: string };

export async function setTelegram(change: TelegramChange) {
  return db.transaction(async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(7202669)`);
    const { config: before, version } = await telegramSnapshot(tx);
    if (change.expectedVersion !== undefined && change.expectedVersion !== version) {
      throw createError({ statusCode: 409, message: 'Telegram settings changed. Refresh and try again.' });
    }
    const { channel, description } = 'channel' in change ? change : before;
    const config = { enabled: change.enabled, channel, description };
    if (config.enabled && telegramSetupReason(channel, !!telegramToken(), isDemoMode())) {
      throw createError({ statusCode: 409, message: 'Telegram posting is unavailable' });
    }
    // Turned on, or another channel: start from now
    if (config.enabled && (!before.enabled || before.channel !== config.channel)) {
      await setSetting(SETTINGS_KEYS.TELEGRAM_STATE, JSON.stringify(freshState()), tx);
    }
    await setSetting(SETTINGS_KEYS.TELEGRAM, JSON.stringify(config), tx);
    return config;
  });
}

/** Why nothing may be posted now, whatever the settings say. Null when posting is allowed. */
export async function telegramBlocked(): Promise<string | null> {
  if (isDemoMode()) return 'Nothing is posted on a demo site';
  // Names and descriptions are ciphertext, and nothing may leave the site
  const [panic] = await db.select().from(schema.panicState).limit(1);
  return panic?.isEncrypted ? 'Nothing is posted in panic mode' : null;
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
    retryAfter: Number.isFinite(wait) && wait > 0 ? wait : 0,
  };
}

/** The oldest torrent visible to members and not posted yet */
async function nextTorrent(state: TelegramState) {
  const { torrents: t, categories } = schema;
  const published = sql`date_trunc('milliseconds', coalesce(${t.approvedAt}, ${t.createdAt}))`;
  const [torrent] = await db
    .select({
      id: t.id, at: sql<string>`${published}::text`, name: t.name, size: t.size,
      description: t.description, category: categories.name,
    })
    .from(t)
    .leftJoin(categories, eq(categories.id, t.categoryId))
    .where(and(
      eq(t.isActive, true), eq(t.isApproved, true),
      sql`${published} > ${readFrom(state)}::timestamp`,
      notInArray(t.id, state.posted.map(({ id }) => id)),
      sql`${published} > now()::timestamp - ${MAX_AGE}::interval`,
      sql`${published} <= now()::timestamp - ${SETTLE}::interval`
    ))
    .orderBy(asc(published), asc(t.id))
    .limit(1);
  return torrent;
}

/**
 * Post what was published since the last run. Progress is saved after each
 * message: a failure stops the run, and the next one starts at that torrent.
 *
 * A run can last more than a minute, so the right to post is checked again
 * before each message: the settings, panic mode, and `keepOwnership`, which
 * tells whether this node is still the one that posts. Each torrent is read just
 * before it is posted, so one removed meanwhile is never announced.
 */
export async function postNewTorrents(
  keepOwnership: () => Promise<boolean> = async () => true,
  clock: () => number = Date.now
): Promise<number> {
  const { enabled, channel } = await getTelegram();
  if (!enabled || !telegramToken()) return 0;
  let saved = await getSettingFresh(SETTINGS_KEYS.TELEGRAM_STATE);
  const state = parseTelegramState(saved);
  if (saved === null || !state) {
    await setSetting(SETTINGS_KEYS.TELEGRAM_STATE, JSON.stringify(freshState(new Date(clock()))));
    return 0;
  }
  if (state.pauseUntil > clock()) return 0;

  // False when an admin started over meanwhile: this run must not undo it
  const save = async (next: TelegramState) => {
    const value = JSON.stringify(next);
    const written = await replaceSetting(SETTINGS_KEYS.TELEGRAM_STATE, saved!, value);
    saved = value;
    return written;
  };

  let sent = 0;
  let progress = state;
  while (sent < PER_RUN) {
    if (!(await keepOwnership()) || await telegramBlocked()) break;
    const torrent = await nextTorrent(progress);
    if (!torrent) break;
    const config = await getTelegram();
    if (!config.enabled || config.channel !== channel) break;
    // Turned off and on again: that starts from now, in another run
    if (await getSettingFresh(SETTINGS_KEYS.TELEGRAM_STATE) !== saved) break;
    const result = await sendTelegram(channel, telegramText({
      ...torrent, excerpt: config.description ? releaseExcerpt(torrent.description) : '',
    }));
    if (!result.ok) {
      const pauseUntil = result.retryAfter ? clock() + result.retryAfter * 1000 : 0;
      if (result.error !== progress.error || pauseUntil) await save({ ...progress, error: result.error, pauseUntil });
      break;
    }
    progress = afterPosting(progress, torrent, new Date(clock()));
    sent++;
    if (!(await save(progress))) break;
  }
  return sent;
}
