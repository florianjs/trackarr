// Cost of the main pages and of each plugin block, on a disposable database.
//   npm run build && node tests/page-cost/run.mjs [--write] [--app <folder with another .output>]
//   node tests/page-cost/run.mjs --queries "page: polls"   lists the SQL of one page
// Needs Docker. Chrome is optional (CHROME_PATH names another one): without it,
// browser API calls are skipped.
import { spawn, execFileSync } from 'node:child_process';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { appendFileSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { gzipSync } from 'node:zlib';
import { nextBudget, overBudget, table } from './budget.mjs';
import { MCP_TEST_CALLBACK, REST_CATALOGUE_FIXTURE, runRestSmoke } from '../mcp/smoke.mjs';

const option = (name) => process.argv.includes(name) && process.argv[process.argv.indexOf(name) + 1];
const root = resolve(import.meta.dirname, '../..');
const app = resolve(option('--app') || root);
const restSmoke = process.argv.includes('--rest-smoke');
const budgetFile = new URL('budget.json', import.meta.url);
const REQUESTS = Number(process.env.REQUESTS || 200);
const sleep = (ms) => new Promise((done) => setTimeout(done, ms));
const docker = (...args) => execFileSync('docker', args, { encoding: 'utf8' }).trim();
const cleanups = [];
const clean = () => { for (const step of cleanups.splice(0).reverse()) try { step(); } catch { /* already gone */ } };
process.on('exit', clean);
for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => process.exit(130));
async function until(what, ready) {
  for (let i = 0; i < 120; i++) { if (await ready()) return; await sleep(250); }
  throw new Error(what + ' was not ready after 30 seconds');
}
const quiet = (action) => { try { return action(); } catch { return false; } };

// ---- Disposable database, cache and server
function container(...args) {
  const id = docker('run', '--detach', '--rm', ...args);
  cleanups.push(() => docker('rm', '--force', '--volumes', id));
  return id;
}
const postgres = container('--publish', '127.0.0.1::5432', '--env', 'POSTGRES_USER=tracker', '--env', 'POSTGRES_PASSWORD=cost', '--env', 'POSTGRES_DB=trackarr',
  'postgres:17-alpine', '-c', 'shared_preload_libraries=pg_stat_statements');
const redis = container('--publish', '127.0.0.1::6379', 'redis:7-alpine', 'redis-server', '--requirepass', 'cost');
const address = (id, port) => docker('port', id, port).split('\n')[0];
const sql = (query) => docker('exec', postgres, 'psql', '-U', 'tracker', 'trackarr', '-v', 'ON_ERROR_STOP=1', '-Atc', query);
await until('PostgreSQL', () => quiet(() => docker('exec', postgres, 'pg_isready', '-h', '127.0.0.1', '-U', 'tracker')));
sql('create extension pg_trgm; create extension pg_stat_statements');

const port = await new Promise((done) => { const s = net.createServer().listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => done(port)); }); });
const base = `http://127.0.0.1:${port}`;
const secret = () => randomBytes(32).toString('hex');
const env = {
  PATH: process.env.PATH, HOME: process.env.HOME, NODE_ENV: 'production', HOST: '127.0.0.1', PORT: String(port),
  DATABASE_URL: `postgres://tracker:cost@${address(postgres, '5432')}/trackarr`, DB_SSL: 'false',
  REDIS_URL: `redis://:cost@${address(redis, '6379')}`, REDIS_PASSWORD: 'cost',
  NUXT_SESSION_COOKIE_SECURE: 'false', TRUSTED_PROXIES: '127.0.0.1',
  NUXT_APP_SECRET: secret(), IP_HASH_SECRET: secret(), ADMIN_API_KEY: secret(),
  ...(restSmoke && {
    MCP_ORIGIN: base, MCP_OAUTH_COOKIE_KEY: secret(),
    MCP_OAUTH_CLIENTS: JSON.stringify([{ id: 'mcp-smoke', name: 'CI REST client', redirectUris: [MCP_TEST_CALLBACK] }]),
  }),
};
execFileSync('./scripts/db-push.sh', ['--force'], { cwd: root, env, stdio: ['ignore', 'ignore', 'inherit'] });
// The server reports its own CPU time: ps only counts whole seconds on Linux
const probe = 'data:text/javascript,process.on("message",()=>process.send(process.cpuUsage()))';
const server = spawn(process.execPath, ['--import', probe, '.output/server/index.mjs'], { cwd: app, env: { ...env, NODE_OPTIONS: process.env.SERVER_OPTIONS ?? '' }, stdio: ['ignore', 'ignore', 'pipe', 'ipc'] });
let log = '';
server.stderr.on('data', (chunk) => { log = (log + chunk).slice(-4000); });
cleanups.push(() => server.kill());
const cpu = () => new Promise((done) => { server.once('message', ({ user, system }) => done((user + system) / 1000)); server.send('cpu'); });
await until('The server', () => fetch(base + '/api/auth/status').then((r) => r.ok, () => false)).catch((error) => { console.error(log); throw error; });

// ---- Members. The rate limits count addresses, so each request has its own
let requests = 0;
class Member {
  cookie = '';
  async call(method, path, body) {
    requests++;
    const response = await fetch(base + path, {
      method, redirect: 'manual', body: body && JSON.stringify(body),
      headers: {
        origin: base, cookie: this.cookie, 'x-forwarded-for': `10.${requests >> 16 & 255}.${requests >> 8 & 255}.${requests & 255}`,
        ...(body && { 'content-type': 'application/json' }),
      },
    });
    const session = response.headers.getSetCookie().findLast((c) => c.startsWith('nuxt-auth-session='));
    if (session) this.cookie = session.split(';')[0];
    const text = await response.text();
    if (response.status !== 200) throw new Error(`${method} ${path}: ${response.status} ${text.slice(0, 300)}`);
    return text;
  }
  async register(username, more = {}) {
    const { challenge, difficulty } = JSON.parse(await this.call('GET', '/api/auth/pow'));
    let nonce = 0;
    let hash;
    do hash = createHash('sha256').update(`${challenge}:${++nonce}`).digest('hex');
    while (BigInt('0x' + hash) >> BigInt(256 - difficulty));
    await this.call('POST', '/api/auth/register', {
      username, authSalt: secret(), authVerifier: secret(), powChallenge: challenge, powNonce: String(nonce), powHash: hash, ...more,
    });
    return this;
  }
}
const panicPassword = 'Panic-password-123!';
const admin = await new Member().register('ada', { panicPassword });
sql("insert into settings (key, value) values ('registration_open', 'true') on conflict (key) do update set value = 'true'");
const members = [];
for (let i = 0; i < (restSmoke ? 1 : 4); i++) members.push(await new Member().register('member' + i));
if (restSmoke) {
  sql(`
    insert into torrents (id, info_hash, name, size, uploader_id, description, torrent_data, is_active, is_approved, approved_at, created_at)
    select 'rest-catalogue-fixture', repeat('e', 40), '${REST_CATALOGUE_FIXTURE}', 100, id, 'Fixture',
      convert_to('d4:infodee', 'UTF8'), true, true, now(), now()
    from users where username = 'member0'
  `);
  await runRestSmoke(base, admin.cookie, members[0].cookie);
  const encryption = JSON.parse(await admin.call('POST', '/api/admin/panic/encrypt', {
    confirm: 'ENCRYPT_ALL_DATA', panicPassword,
  }));
  if (encryption.redisPurgePending !== false) throw new Error('Normal panic Redis cleanup did not complete');
  // Simulate a durable pending marker after encryption. The preceding request
  // has already inspected the status, so the restore must read fresh state.
  sql("insert into settings (key, value) values ('panic_redis_purge_pending', 'true') on conflict (key) do update set value = 'true'");
  const activityKey = 'ot:mcp:activity:user:fixture';
  const redisCommand = (...args) => docker('exec', '--env', 'REDISCLI_AUTH=cost', redis, 'redis-cli', ...args);
  redisCommand('SET', activityKey, 'synthetic');
  const restoration = JSON.parse(await new Member().call('POST', '/api/admin/panic/restore', { panicPassword }));
  const pending = sql("select count(*) from settings where key = 'panic_redis_purge_pending'");
  if (!restoration.redisPurged || pending !== '0' || redisCommand('EXISTS', activityKey) !== '0') {
    throw new Error('Restore did not retry the pending panic Redis cleanup');
  }
  // An interrupted cleanup on an unlocked site retains its original cutoff.
  const cutoff = Date.now();
  const progress = JSON.stringify({
    cursor: '0', fixedKeysPurged: false,
    trackerAbuseBefore: cutoff, torznabBlocksBefore: cutoff, securityAlertsBefore: cutoff,
  });
  sql(`insert into settings (key, value) values ('panic_redis_purge_pending', '${progress}')`);
  redisCommand('SET', activityKey, 'synthetic');
  const torznabBlocks = 'ot:torznab:blocked';
  redisCommand('HSET', torznabBlocks,
    'old-fixture', JSON.stringify({ blockedAt: cutoff - 1 }),
    'new-fixture', JSON.stringify({ blockedAt: cutoff + 1 }));
  const alertInbox = 'ot:security:alerts';
  const oldAlert = JSON.stringify({ timestamp: new Date(cutoff - 1).toISOString(), title: 'Old fixture' });
  const newAlert = JSON.stringify({ timestamp: new Date(cutoff + 1).toISOString(), title: 'New fixture' });
  redisCommand('LPUSH', alertInbox, oldAlert, newAlert);
  const cleanup = JSON.parse(await admin.call('POST', '/api/admin/panic/redis-purge', {}));
  if (cleanup.redisPurgePending || redisCommand('EXISTS', activityKey) !== '0') {
    throw new Error('The admin could not resume a pending purge on the restored site');
  }
  if (redisCommand('HEXISTS', torznabBlocks, 'old-fixture') !== '0' ||
      redisCommand('HEXISTS', torznabBlocks, 'new-fixture') !== '1') {
    throw new Error('A pending purge must preserve the newer Torznab block');
  }
  if (redisCommand('LPOS', alertInbox, oldAlert) !== '' || !/^\d+$/.test(redisCommand('LPOS', alertInbox, newAlert))) {
    throw new Error('A pending purge must preserve the newer security alert');
  }
  process.exit(0);
}

// ---- The same content every time
sql(`
  insert into categories (id, name, slug) select 'cost' || i, 'Category ' || i, 'cost-' || i from generate_series(1, 6) i;
  insert into torrents (id, info_hash, name, size, category_id, uploader_id, description, torrent_data, is_active, is_approved, approved_at, created_at)
    select 'cost' || i, lpad(to_hex(i), 40, '0'), 'Release.Number.' || i || '.1080p.WEB-DL', i * 7000000::bigint, 'cost' || (1 + i % 6),
      (select id from users where username = 'member' || (i % 4)), repeat('A plain description. ', 20), convert_to('d4:infodee', 'UTF8'), true, true,
      now() - i * interval '1 minute', now() - i * interval '1 minute' from generate_series(1, 2000) i;
  insert into torrent_stats (info_hash, seeders, leechers, completed)
    select info_hash, length(name), 2, 10 from torrents on conflict do nothing;
  insert into torrent_comments (id, torrent_id, author_id, content)
    select 'cost' || i, 'cost1', (select id from users where username = 'member' || (i % 4)), 'Comment number ' || i from generate_series(1, 20) i;
  analyze`);
const day = (n) => new Date(Date.now() + n * 86_400_000).toISOString();
const plugins = [
  { id: 'polls', question: 'Which film on Friday?', choices: ['One', 'Two', 'Three', 'Four'] },
  { id: 'countdown', title: 'Freeleech weekend', endsAt: day(9) },
  { id: 'guides', home: { fallback: 'en', translations: { en: { title: 'First week', body: '<p>Keep seeding.</p>'.repeat(10) } } } },
];
for (const config of plugins) {
  await admin.call('PUT', '/api/admin/plugins', { action: 'configure', config, revision: 0 });
  sql(`update site_plugins set enabled = true where id = '${config.id}'`);
}
const block = (type) => ({ id: randomUUID(), type, half: false, screens: 'all', titles: {}, ...(type === 'text' && { text: { en: 'Some text.' } }) });
const BLOCKS = ['releases', 'polls', 'countdown', 'guides', 'quests', 'shoutbox', 'online'];
for (const type of ['text', ...BLOCKS]) {
  await admin.call('PUT', '/api/admin/pages', { revision: 0, action: 'publish', draft: {
    slug: type, titles: { en: type }, labels: {}, fallback: 'en', menu: false, audience: 'member', blocks: [block('text'), ...(type === 'text' ? [] : [block(type)])],
  } });
}
await sleep(1500);

// ---- API calls of a real browser once the page is open. The proxy signs it in
const chrome = [process.env.CHROME_PATH, '/usr/bin/google-chrome', '/usr/bin/chromium', '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'].find((path) => path && existsSync(path));
async function browserCalls(path) {
  if (!chrome) return null;
  const calls = [];
  let scripts = 0;
  let loading = 0;
  const proxy = http.createServer((request, response) => {
    if (request.url.startsWith('/api/') && !request.url.startsWith('/api/_nuxt_icon/')) calls.push(request.url);
    if (request.url.startsWith('/_nuxt/')) {
      scripts++;
      loading++;
      response.once('close', () => loading--);
    }
    request.pipe(http.request(base + request.url, { method: request.method, headers: { ...request.headers, host: new URL(base).host, cookie: members[0].cookie } }, (answer) => {
      response.writeHead(answer.statusCode, answer.headers);
      answer.pipe(response);
    }).on('error', () => response.destroy()));
  }).listen(0, '127.0.0.1');
  await new Promise((done) => proxy.once('listening', done));
  const profile = mkdtempSync(join(tmpdir(), 'page-cost-'));
  const tab = spawn(chrome, ['--headless=new', '--no-sandbox', '--disable-gpu', '--no-first-run', `--user-data-dir=${profile}`,
    '--remote-debugging-port=0', `http://127.0.0.1:${proxy.address().port}${path}`], { stdio: 'ignore' });
  cleanups.push(() => { tab.kill(); rmSync(profile, { recursive: true, force: true }); });
  // The page has its scripts, then asks for nothing during two seconds
  let seen = 0;
  let quietSince = Date.now();
  await until(`${path} in Chrome`, () => {
    if (loading || !scripts || seen !== calls.length + scripts) quietSince = Date.now();
    seen = calls.length + scripts;
    return Date.now() - quietSince >= 2000;
  });
  const count = calls.length;
  if (process.env.DEBUG) console.log(path, scripts, calls);
  tab.kill();
  await new Promise((done) => (tab.exitCode === null && tab.signalCode === null ? tab.once('exit', done) : done()));
  rmSync(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  proxy.close();
  return count;
}

// ---- Measures
const queries = () => Number(sql(`select coalesce(sum(calls), 0) from pg_stat_statements s join pg_database d on d.oid = s.dbid
  where d.datname = 'trackarr' and query not ilike '%pg_stat_statements%'`));
const median = (values) => values.toSorted((a, b) => a - b)[values.length >> 1];
async function visit(path, count) {
  let html = '';
  for (let i = 0; i < count; i += 4) html = (await Promise.all(members.map((member) => member.call('GET', path))))[0];
  return html;
}
const PAGES = { home: '/', torrents: '/torrents', torrent: '/torrents/' + '1'.padStart(40, '0'), 'page: text': '/p/text' };
for (const type of BLOCKS) PAGES['page: ' + type] = '/p/' + type;
const listed = option('--queries');
if (listed) {
  const reset = () => sql('select pg_stat_statements_reset()');
  await visit(PAGES[listed], 40);
  reset();
  await visit(PAGES[listed], 40);
  console.log(sql(`select round(calls / 40.0, 1) || 'x  ' || round((total_exec_time / 40)::numeric, 2) || ' ms  ' || left(regexp_replace(query, '\\s+', ' ', 'g'), 330)
    from pg_stat_statements s join pg_database d on d.oid = s.dbid where d.datname = 'trackarr' and calls >= 10 and query not ilike '%pg_stat_statements%' order by calls desc, query`));
  clean();
  process.exit(0);
}
const results = Object.fromEntries(Object.keys(PAGES).map((name) => [name, { cpu: [] }]));
await visit('/', 100);
// Three rounds spread over the run, so that a busy moment does not hit one page only
for (let round = 0; round < 3; round++) {
  for (const [name, path] of Object.entries(PAGES)) {
    const row = results[name];
    await visit(path, 24);
    const [before, count] = [await cpu(), queries()];
    const html = await visit(path, REQUESTS / 2);
    row.cpu.push((await cpu() - before) / (REQUESTS / 2));
    row.queries = Math.min(row.queries ?? Infinity, Math.round((queries() - count) / (REQUESTS / 2) * 10) / 10);
    row.html = Math.round(Buffer.byteLength(html) / 102.4) / 10;
    row.gzip = Math.round(gzipSync(html).length / 102.4) / 10;
  }
}
for (const row of Object.values(results)) row.cpu = Math.round(median(row.cpu) * 10) / 10;
const waiting = Object.entries(PAGES);
await Promise.all(Array.from({ length: 4 }, async () => {
  for (let next; (next = waiting.shift());) results[next[0]].calls = await browserCalls(next[1]);
}));

const budget = existsSync(budgetFile) ? JSON.parse(readFileSync(budgetFile, 'utf8')) : {};
const report = table(results, budget);
console.log(report);
if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, report + '\n');
if (process.argv.includes('--write')) writeFileSync(budgetFile, JSON.stringify(nextBudget(results, budget), null, 2) + '\n');
const over = overBudget(results, budget);
for (const line of over) console.log('Over budget: ' + line);
clean();
process.exit(over.length && !process.argv.includes('--write') ? 1 : 0);
