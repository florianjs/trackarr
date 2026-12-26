const DEFAULT_SECONDS = 5 * 60;
const MAX_SECONDS = 60 * 60;

/**
 * BROWSER_CACHE_SECONDS, in milliseconds: how long an open tab keeps the
 * categories and the description policy. 0 asks again on every page, one hour
 * at most; anything that is not a whole number keeps the default.
 */
export function browserCacheMs(value: string | undefined): number {
  const text = value?.trim() ?? '';
  const seconds = /^\d+$/.test(text) ? Math.min(Number(text), MAX_SECONDS) : DEFAULT_SECONDS;
  return seconds * 1000;
}
