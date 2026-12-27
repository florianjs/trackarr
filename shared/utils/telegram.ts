import { z } from 'zod';
import { databaseTime } from './databaseTime';

/** New torrents posted in a Telegram channel. Off by default. */
export const telegramSchema = z.object({
  enabled: z.boolean(),
  // Public channel (@name) or numeric id of a private one
  channel: z.string().trim().regex(/^(?:@[A-Za-z][A-Za-z0-9_]{3,31}|-100\d{5,14})$/).or(z.literal('')),
  description: z.boolean(),
}).refine((config) => !config.enabled || config.channel !== '');
export type TelegramConfig = z.infer<typeof telegramSchema>;

export const DEFAULT_TELEGRAM: TelegramConfig = { enabled: false, channel: '', description: true };

export function telegramSetupReason(channel: string, hasToken: boolean, demo: boolean) {
  if (demo) return 'demo' as const;
  if (!hasToken) return 'token' as const;
  if (!channel) return 'channel' as const;
}

const stateSchema = z.object({
  // Dates as the database writes them, so that they compare as text.
  // Nothing published before this is ever posted
  since: z.string(),
  // The latest torrent posted
  at: z.string(),
  // Those already posted among the ones that are read again
  posted: z.array(z.object({ id: z.string(), at: z.string() })),
  sentAt: z.string().nullable(),
  error: z.string().nullable(),
  pauseUntil: z.number(),
});
export type TelegramState = z.infer<typeof stateSchema>;

function parse<T>(schema: z.ZodType<T>, raw: string | null): T | null {
  if (!raw) return null;
  try {
    const parsed = schema.safeParse(JSON.parse(raw));
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}
export const parseTelegram = (raw: string | null): TelegramConfig => parse(telegramSchema, raw) ?? DEFAULT_TELEGRAM;
export const parseTelegramState = (raw: string | null): TelegramState | null => parse(stateSchema, raw);

/** Start after everything already on the site: turning the bot on posts no backlog */
export function freshState(now = new Date()): TelegramState {
  const since = databaseTime(now);
  return { since, at: since, posted: [], sentAt: null, error: null, pauseUntil: 0 };
}

// A torrent gets its date before it is saved: with many screenshots or a busy
// server, it can appear after a more recent one was posted. So the last minutes
// are read again each time.
const LATE_MS = 10 * 60_000;

/** Only what was published after this is read */
export function readFrom({ since, at }: Pick<TelegramState, 'since' | 'at'>): string {
  const from = databaseTime(new Date(Date.parse(`${at.replace(' ', 'T')}Z`) - LATE_MS));
  return from > since ? from : since;
}

export function afterPosting(state: TelegramState, torrent: { id: string; at: string }, now: Date): TelegramState {
  const at = torrent.at > state.at ? torrent.at : state.at;
  const from = readFrom({ since: state.since, at });
  return {
    since: state.since, at, sentAt: now.toISOString(), error: null, pauseUntil: 0,
    posted: [...state.posted, { id: torrent.id, at: torrent.at }].filter((one) => one.at > from),
  };
}

export interface TelegramTorrent {
  name: string;
  category: string | null;
  size: number;
  excerpt: string;
}

function size(bytes: number): string {
  const units = ['B', 'KiB', 'MiB', 'GiB', 'TiB'];
  let value = bytes;
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) { value /= 1024; unit++; }
  return `${unit ? value.toFixed(value < 10 ? 2 : 1) : value} ${units[unit]}`;
}

/**
 * What leaves the site. Nobody outside may learn who uploaded a torrent, its
 * info hash or the address of the tracker, so none of them is an input.
 */
export function telegramText(torrent: TelegramTorrent): string {
  return [
    torrent.name.slice(0, 300),
    [torrent.category, size(torrent.size)].filter(Boolean).join(' · '),
    torrent.excerpt && `\n${torrent.excerpt}`,
  ].filter(Boolean).join('\n');
}
