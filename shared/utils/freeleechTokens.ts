/**
 * Personal freeleech tokens: a member spends one on a torrent, and what they
 * download there does not count against their ratio until it expires.
 */

export const DEFAULT_TOKEN_HOURS = 7 * 24;
export const MAX_TOKEN_HOURS = 365 * 24;
export const QUEST_REWARD_TOKENS_MAX = 10;
export const MILESTONE_REWARD_TOKENS_MAX = 50;

export function parseTokenHours(value: string | null | undefined): number {
  const hours = Number(value);
  return Number.isInteger(hours) && hours >= 1 && hours <= MAX_TOKEN_HOURS ? hours : DEFAULT_TOKEN_HOURS;
}

export const tokenRunning = (expiresAt: number | null | undefined, now = Date.now()) =>
  !!expiresAt && expiresAt > now;
