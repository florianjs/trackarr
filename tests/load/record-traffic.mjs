// Records what a real browser sends for each journey (load audit input).
// node record-traffic.mjs <vm ip> <out.json>
import { chromium } from '@playwright/test';
import { writeFileSync } from 'node:fs';

const [vmIp, out] = process.argv.slice(2);
const BASE = 'https://trackarr.localhost';
const browser = await chromium.launch({ args: [`--host-resolver-rules=MAP *.localhost ${vmIp}`] });
const context = await browser.newContext({
  baseURL: BASE,
  ignoreHTTPSErrors: true,
  viewport: { width: 1280, height: 900 },
  extraHTTPHeaders: { 'X-Test-Client': '10.200.0.1' },
});
const page = await context.newPage();

let current = null;
const journeys = {};
page.on('requestfinished', async (request) => {
  if (!current) return;
  const url = new URL(request.url());
  if (url.origin !== BASE) return;
  const response = await request.response();
  const sizes = await request.sizes().catch(() => null);
  journeys[current].push({
    method: request.method(),
    path: url.pathname + url.search,
    type: request.resourceType(),
    status: response?.status() ?? 0,
    bytes: sizes?.responseBodySize ?? 0,
    at: Date.now(),
  });
});
const journey = async (name, fn, settleMs = 1500) => {
  journeys[name] = [];
  current = name;
  const start = Date.now();
  await fn();
  await page.waitForLoadState('networkidle').catch(() => {});
  await page.waitForTimeout(settleMs);
  for (const r of journeys[name]) r.at -= start;
  current = null;
};

await journey('login', async () => {
  await page.goto('/auth/login');
  await page.waitForLoadState('networkidle');
  await page.getByRole('textbox', { name: 'Username', exact: true }).fill('load_u1');
  await page.getByRole('textbox', { name: 'Password', exact: true }).fill('LoadTest123!');
  await page.getByRole('button', { name: 'Sign In' }).click();
  await page.getByRole('button', { name: 'Account menu' }).waitFor();
});
// Full page load (new tab, bookmark): server-rendered, then hydration calls
await journey('home_full_load', () => page.goto('/'));
// The tab stays open and visible on the home page: background polling only
await journey('home_idle_60s', () => page.waitForTimeout(60_000), 0);
// In-app navigation (no full reload)
const nav = (name) => page.getByRole('navigation').getByRole('link', { name, exact: true }).click();
await journey('nav_torrents', () => nav('Torrents'));
await journey('torrents_page_2', async () => {
  const next = page.getByRole('button', { name: /next/i }).or(page.getByRole('link', { name: /next/i })).first();
  if (await next.count()) await next.click();
});
await journey('torrent_detail', () => page.locator('a[href^="/torrents/"]').first().click());
await journey('torrent_download', async () => {
  const download = page.waitForEvent('download', { timeout: 10_000 }).catch(() => null);
  await page.getByRole('button', { name: /download/i }).or(page.getByRole('link', { name: /download/i })).first().click();
  await download;
});
await journey('search', () => page.goto('/search?q=dark+river'));
await journey('nav_forum', () => nav('Forum'));
await journey('forum_category', () => page.locator('a[href^="/forum/category/"]').first().click());
await journey('forum_topic', () => page.locator('a[href^="/forum/topic/"]').first().click());
await journey('nav_shoutbox', () => nav('Shoutbox'));
await journey('nav_messages', () => nav('Messages'));
await journey('nav_bounties', () => nav('Bounties'));
await journey('nav_profile', () => nav('My profile'));
await journey('nav_home', () => nav('Home'));

writeFileSync(out, JSON.stringify(journeys, null, 1));
for (const [name, requests] of Object.entries(journeys)) {
  const dynamic = requests.filter((r) => !r.path.startsWith('/_nuxt/'));
  console.log(`${name.padEnd(18)} ${String(requests.length).padStart(3)} requests, ${dynamic.length} dynamic`);
}
await browser.close();
