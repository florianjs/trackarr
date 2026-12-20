// Server policy. Database settings cannot enable downloads or chat on a demo.
export function isDemoMode(): boolean {
  return process.env.TRACKARR_DEMO === 'true';
}

export function requireTorrentDownloads() {
  if (isDemoMode()) {
    throw createError({ statusCode: 403, message: 'Downloads are disabled on the demo.' });
  }
}

// Reserved for fictional releases. No simulated peers are published to Redis.
export const DEMO_HASH_PREFIX = 'de00de00de00';
export function demoSwarm(hash: string) {
  if (!isDemoMode() || !hash.startsWith(DEMO_HASH_PREFIX)) return;
  const n = parseInt(hash.slice(-6), 16);
  return { seeders: 2 + n % 127, leechers: n % 17, completed: 140 + n % 1500 };
}
