import { afterEach, describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import { computed, ref } from 'vue';
import { useAdminNavigation } from '../app/composables/useAdminNavigation';
import { useDemoMode } from '../app/composables/useDemoMode';
import { DEMO_HASH_PREFIX, demoSwarm, isDemoMode, requireTorrentDownloads } from '../server/utils/demo';
import { cosmeticTypes, variants } from '../shared/utils/cosmetics';
import { shop } from '../scripts/demo-data';

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe('demo policy', () => {
  const hash = DEMO_HASH_PREFIX + '1'.repeat(28);
  it.each([undefined, 'false', '0'])('keeps normal tracker behavior for %s', value => {
    vi.stubEnv('TRACKARR_DEMO', value);
    expect(isDemoMode()).toBe(false);
    expect(demoSwarm(hash)).toBeUndefined();
    expect(requireTorrentDownloads).not.toThrow();
  });

  it('refuses downloads and simulates only fixture swarms', () => {
    vi.stubEnv('TRACKARR_DEMO', 'true');
    vi.stubGlobal('createError', (args: object) => Object.assign(new Error(), args));
    expect(requireTorrentDownloads).toThrow(expect.objectContaining({
      statusCode: 403, message: 'Downloads are disabled on the demo.',
    }));
    expect(demoSwarm(hash)?.seeders).toBeGreaterThan(0);
    expect(demoSwarm('a'.repeat(40))).toBeUndefined();
  });

  it('only exposes shoutbox tools once branding confirms a regular installation', () => {
    const data = ref<{ demoMode?: boolean }>();
    vi.stubGlobal('useNuxtData', () => ({ data }));
    vi.stubGlobal('computed', computed);
    vi.stubGlobal('useDemoMode', useDemoMode);
    vi.stubGlobal('useI18n', () => ({ t: (key: string) => key }));
    vi.stubGlobal('useRoute', () => ({ path: '/admin/shoutbox' }));

    const { groups, destinations, current } = useAdminNavigation();
    for (const mode of [undefined, false, true, undefined, false]) {
      data.value = mode === undefined ? undefined : { demoMode: mode };
      const visible = mode === false;
      expect(groups.value.some(g => g.items.some(i => i.to === '/admin/shoutbox'))).toBe(visible);
      expect(destinations.value.some(i => i.to === '/admin/shoutbox')).toBe(visible);
      expect(Boolean(current.value)).toBe(visible);
    }
  });

  it('offers each cosmetic once with an ID accepted at checkout', () => {
    expect(new Set(shop.map(item => item.id)).size).toBe(shop.length);
    for (const item of shop) expect(z.uuid().safeParse(item.id).success).toBe(true);
    for (const type of cosmeticTypes) {
      expect(shop.filter(item => item.type === type).map(item => item.value))
        .toEqual(variants[type].map((_, index) => index + 1));
    }
  });
});

// Run with a local migrated PostgreSQL database. All seed queries use the
// same connection and can see only temporary tables, dropped at disconnect.
it.skipIf(!process.env.DEMO_TEST_DATABASE_URL)('previews, seeds and re-runs without changing existing data', async () => {
  const url = process.env.DEMO_TEST_DATABASE_URL!;
  expect(['localhost', '127.0.0.1']).toContain(new URL(url).hostname);
  vi.stubEnv('DATABASE_URL', url);
  vi.stubEnv('DB_POOL_MAX', '1');
  vi.stubEnv('TRACKARR_DEMO', 'true');
  const { db: database, closeDatabase, schema: s } = await import('../server/db');
  const { seedDemo: seed } = await import('../scripts/seed-demo');
  const { sql } = await import('drizzle-orm');
  try {
    await database.transaction(async db => {
      const seedDemo = (apply = false) => seed(apply, db);
      await db.execute(sql`set local search_path = pg_temp`);
      for (const table of [
        'users', 'shop_items', 'categories', 'member_cosmetics', 'member_preferences', 'member_trophies',
        'trophies', 'panic_state', 'uploads', 'torrents', 'torrent_stats', 'torrent_comments',
        'bounties', 'bounty_contributions', 'forum_categories', 'forum_topics', 'forum_posts',
      ]) {
        await db.execute(sql.raw('create temporary table ' + table + ' (like public.' + table + ' including defaults including indexes)'));
      }
      await expect(seedDemo(true)).rejects.toThrow('first administrator');
      await db.insert(s.users).values({ id: 'existing', username: 'Demo_Orion', isAdmin: true, passkey: 'unused', bonusPoints: 89 });
      await db.insert(s.shopItems).values({ ...shop[0]!, id: 'custom', price: 99 });
      await db.insert(s.panicState).values({ isEncrypted: true });
      await expect(seedDemo(true)).rejects.toThrow('Panic mode');
      await db.update(s.panicState).set({ isEncrypted: false });
      const expected = { releases: 96, members: 24, shopItems: shop.length - 1 };
      expect(await seedDemo()).toEqual(expected);
      expect(await db.$count(s.users)).toBe(1);
      expect(await db.$count(s.torrents)).toBe(0);
      expect(await seedDemo(true)).toEqual(expected);
      expect(await seedDemo(true)).toEqual({ releases: 0, members: 0, shopItems: 0 });
      expect(await db.$count(s.shopItems)).toBe(shop.length);
      expect(await db.$count(s.uploads)).toBe(192);
      expect(await db.$count(s.torrentComments)).toBe(36);
      expect(await db.$count(s.bountyContributions)).toBe(12);
      expect(await db.$count(s.forumPosts)).toBe(12);
      expect(await db.$count(s.torrents, sql`torrent_data is not null`)).toBe(0);
      expect(await db.$count(s.users, sql`is_admin and bonus_points = 89`)).toBe(1);
      expect(await db.$count(s.shopItems, sql`id = 'custom' and price = 99`)).toBe(1);
    });
  } finally {
    await closeDatabase();
  }
}, 30_000);
