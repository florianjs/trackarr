import assert from 'node:assert/strict';
import { execFile, spawn } from 'node:child_process';
import { createServer } from 'node:http';
import bencode from 'bencode';
import { mkdtemp, mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

const bundledCli = fileURLToPath(new URL('../../public/tools/trackarr-upload.mjs', import.meta.url));
const run = promisify(execFile);
const importScopes = ['import.prepare', 'import.match', 'import.download', 'import.metadata', 'uploads.create'];

function formText(html, name) {
  const match = new RegExp(`name="${name}"[^>]+value="([^"]+)"`).exec(html);
  assert.ok(match, `Device verification form must contain ${name}`);
  return match[1];
}

function checkDevicePage(html, { theme, locale }) {
  const root = /<html\b[^>]*>/.exec(html)?.[0] ?? '';
  assert.ok(root.includes(`lang="${locale}"`), 'The site language wins over Accept-Language');
  assert.ok(root.includes(`data-theme="${theme}"`), 'The device page uses the theme selected on the site');
  if (locale === 'ar') assert.ok(root.includes('dir="rtl"'), 'Arabic device pages have RTL direction');
  assert.doesNotMatch(html, /\son[a-z][a-z0-9_-]*\s*=/i, 'Inline event handlers are blocked by the tracker CSP');
  assert.doesNotMatch(html, /placeholder="Enter code"/, 'The generated code field uses the site language');
}

async function approveDevice(base, member, url, code, scopes, { theme, locale }) {
  assert.equal(new URL(url).origin, base);
  const deviceRequest = (path, options) => member(path, {
    ...options,
    acceptLanguage: 'en-US',
    cookieOverrides: {
      trackarr_theme: encodeURIComponent(JSON.stringify(theme)),
      trackarr_locale: encodeURIComponent(JSON.stringify(locale)),
    },
  });
  const input = await deviceRequest(url);
  assert.equal(input.status, 200);
  const inputForm = await input.text();
  checkDevicePage(inputForm, { theme, locale });
  const xsrf = formText(inputForm, 'xsrf');
  const confirm = await deviceRequest('/mcp/oauth/device', {
    method: 'POST', body: new URLSearchParams({ user_code: code, xsrf }),
  });
  assert.equal(confirm.status, 200);
  const confirmedForm = await confirm.text();
  checkDevicePage(confirmedForm, { theme, locale });
  assert.match(confirmedForm, /op\.deviceConfirmForm/, 'The displayed device code matches a pending login');
  const accepted = await deviceRequest('/mcp/oauth/device', {
    method: 'POST',
    body: new URLSearchParams({
      user_code: code, xsrf: formText(confirmedForm, 'xsrf'), confirm: 'yes',
    }),
  });
  if (![302, 303].includes(accepted.status)) {
    const body = await accepted.text();
    const detail = /<title>([^<]+)<\/title>/.exec(body)?.[1];
    throw new Error(`Device verification returned HTTP ${accepted.status}${detail ? ` (${detail})` : ''}`);
  }
  const open = new URL(accepted.headers.get('location'), base);
  assert.equal(open.pathname, '/api/mcp/consent');
  const request = open.searchParams.get('open');
  assert.ok(request);
  assert.equal((await member(open)).status, 303);
  const inspection = await member('/api/mcp/consent?request=' + request);
  assert.equal(inspection.status, 200);
  const details = await inspection.json();
  assert.equal(details.surface, 'rest');
  assert.equal(details.returnHost, null);
  assert.deepEqual(details.scopes, scopes);
  const consent = await member('/api/mcp/consent', {
    method: 'POST', body: { request, review: details.review, scopes, approve: true },
  });
  assert.equal(consent.status, 200);
  const { redirect } = await consent.json();
  const finished = await deviceRequest(new URL(redirect, base));
  assert.equal(finished.status, 200);
  checkDevicePage(await finished.text(), { theme, locale });
}

async function previewMigration(admin, archive, downloads, dir, common, opts) {
  const personal = bencode.decode(new Uint8Array(await readFile(join(downloads, (await readdir(downloads))[0]))));
  const announce = new TextDecoder().decode(personal.announce);
  const hash = (await readdir(downloads))[0].replace(/\.torrent$/, '');
  const approval = await admin('/api/mod/torrents/' + hash + '/approve', { method: 'POST' });
  assert.equal(approval.status, 200);
  const calls = [];
  let previous = 'https://old.example/announce';
  const name = new TextDecoder().decode(personal.info.name);
  const server = createServer((request, response) => {
    const url = new URL(request.url, 'http://127.0.0.1');
    const route = url.pathname;
    response.setHeader('Content-Type', 'application/json');
    if (route === '/api/v2/auth/login') {
      response.setHeader('Set-Cookie', 'SID=fixture; Path=/');
      response.end('Ok.');
    } else if (route === '/api/v2/app/version') {
      response.end('v5.1.0');
    } else if (route === '/api/v2/torrents/info') {
      response.end(JSON.stringify([{ hash, progress: 1, save_path: dir, state: 'stoppedUP' }]));
    } else if (route === '/api/v2/torrents/files') {
      response.end(JSON.stringify([{ name, size: personal.info.length, progress: 1 }]));
    } else if (route === '/api/v2/torrents/trackers') {
      response.end(JSON.stringify([{ tier: 0, url: previous }]));
    } else if (route === '/api/v2/torrents/recheck' || route === '/api/v2/torrents/editTracker') {
      calls.push(route);
      if (route.endsWith('/editTracker')) previous = announce;
      response.end();
    } else if (route === '/api/v2/auth/logout') {
      response.end();
    } else {
      response.statusCode = 404;
      response.end();
    }
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  try {
    const args = [bundledCli, archive, '--migrate', '--from', 'https://old.example', ...common];
    const env = {
      ...opts.env, TRACKARR_ANNOUNCE_ORIGIN: new URL(announce).origin,
      QBITTORRENT_URL: 'http://127.0.0.1:' + server.address().port,
      QBITTORRENT_USERNAME: 'fixture', QBITTORRENT_PASSWORD: 'fixture',
    };
    const plan = await run(process.execPath, args, { ...opts, env });
    assert.equal(JSON.parse(plan.stdout.trim()).action, 'replace');
    assert.deepEqual(calls, [], 'Preview must not change qBittorrent state');
    const code = /--confirm ([a-f0-9]{24})/.exec(plan.stderr)?.[1];
    assert.ok(code);
    const applied = await run(process.execPath, [...args, '--confirm', code], { ...opts, env });
    const report = applied.stdout.trim().split('\n').map(line => JSON.parse(line));
    assert.equal(report.at(-1).action, 'recheck-requested');
    assert.deepEqual(calls, ['/api/v2/torrents/recheck', '/api/v2/torrents/editTracker']);
  } finally {
    await new Promise(resolve => server.close(resolve));
  }
}

async function authorizeCli(base, member, common, opts, readOnly = false) {
  const flags = readOnly ? ['--read-only'] : [];
  const scopes = readOnly ? importScopes.filter(scope => scope !== 'uploads.create') : importScopes;
  const child = spawn(process.execPath, [bundledCli, 'auth', 'login', ...common, ...flags], {
    env: opts.env, stdio: ['ignore', 'ignore', 'pipe'],
  });
  let text = '';
  const ended = new Promise((resolve, reject) => {
    child.once('error', reject);
    child.once('exit', resolve);
  });
  let timer;
  const prompt = new Promise((resolve, reject) => {
    timer = setTimeout(() => reject(new Error('CLI did not issue its device prompt')), 10000);
    child.stderr.on('data', chunk => {
      text += chunk;
      const match = /Open this URL on any device: (\S+)\s+Enter this code: ([-a-zA-Z0-9]+)/.exec(text);
      if (match) resolve({ url: match[1], code: match[2] });
    });
    ended.then(code => reject(new Error(`CLI stopped before approval (exit ${code})`)), reject);
  });
  try {
    const authorization = await prompt;
    await approveDevice(base, member, authorization.url, authorization.code, scopes,
      readOnly ? { theme: 'dark', locale: 'ar' } : { theme: 'light', locale: 'fr' });
    const complete = setTimeout(() => child.kill('SIGTERM'), 15000);
    try {
      assert.equal(await ended, 0, 'CLI saved the approved profile');
    } finally {
      clearTimeout(complete);
    }
  } finally {
    clearTimeout(timer);
    if (child.exitCode === null) child.kill('SIGTERM');
  }
}

export async function runUploadCliSmoke(base, member, admin, configure) {
  assert.equal(new URL(base).hostname, '127.0.0.1');
  await configure({ scopes: importScopes, requestLimit: 80, writeLimit: 20 });
  const dir = await mkdtemp(join(tmpdir(), 'trackarr-cli-smoke-'));
  const opts = {
    env: { ...process.env, HOME: dir, USERPROFILE: dir, TRACKARR_CONFIG_DIR: join(dir, 'config'), TRACKARR_API_KEY: '', TRACKARR_PROFILE: '' },
    timeout: 15000,
  };
  const common = ['--url', base];
  try {
    const keyResponse = await member('/api/auth/api-key');
    assert.equal(keyResponse.status, 200);
    const { apiKey } = await keyResponse.json();
    assert.ok(/^tk_/.test(apiKey));
    const legacyDirectory = join(dir, '.config');
    await mkdir(legacyDirectory, { mode: 0o700 });
    await writeFile(join(legacyDirectory, 'trackarr-upload.json'), JSON.stringify({ url: base, key: apiKey }), { mode: 0o600 });

    await authorizeCli(base, member, common, opts);

    const profileFiles = () => readdir(opts.env.TRACKARR_CONFIG_DIR)
      .then(names => names.filter(name => /^oauth-.*\.json$/.test(name)));
    const [profileName] = await profileFiles();
    assert.match(profileName, /^oauth-[a-f0-9]{64}\.json$/);
    const profilePath = join(opts.env.TRACKARR_CONFIG_DIR, profileName);
    const initial = JSON.parse(await readFile(profilePath, 'utf8'));
    const beforeRefresh = initial.connection;
    assert.ok(beforeRefresh.connectionId);
    // Simulate expiry on disk without waiting for the real ten-minute lifetime.
    await writeFile(profilePath, JSON.stringify({
      ...initial, connection: { ...beforeRefresh, accessExpiresAt: 1 },
    }));

    const source = join(dir, 'cli-smoke.txt');
    const output = join(dir, 'exports');
    await writeFile(source, 'Synthetic Trackarr CLI fixture ' + Date.now(), { mode: 0o600 });
    await assert.rejects(run(process.execPath, [
      bundledCli, source, ...common, '--non-interactive',
    ], opts), /Pass --yes/);
    const publication = await run(process.execPath, [
      bundledCli, source, ...common, '--yes', '--non-interactive', '--screens', '0', '--out', output,
    ], opts);
    assert.match(publication.stdout, /Published:/);
    assert.deepEqual(await profileFiles(), [profileName], 'CLI keeps one JSON file for the profile');
    const afterRefresh = JSON.parse(await readFile(profilePath, 'utf8')).connection;
    assert.equal(afterRefresh.connectionId, beforeRefresh.connectionId, 'Refresh keeps the same local authorization');
    assert.ok(afterRefresh.accessToken !== beforeRefresh.accessToken, 'CLI replaced the expired access token');
    assert.ok(afterRefresh.refreshToken !== beforeRefresh.refreshToken, 'CLI saved the rotated refresh token');
    const archive = (await readdir(output)).find(name => name.endsWith('.torrent'));
    assert.ok(archive);
    const checked = await run(process.execPath, [
      bundledCli, output, ...common, '--cross-seed', '--dry-run', '--non-interactive',
    ], opts);
    const rows = checked.stdout.trim().split('\n').map(line => JSON.parse(line));
    assert.equal(rows.length, 1);
    assert.equal(rows[0].status, 'same', 'Cross-seed skips a torrent already using this tracker’s source tag');
    const downloads = join(dir, 'downloads');
    await mkdir(downloads);
    const restored = await run(process.execPath, [
      bundledCli, output, ...common, '--rescue', '--matches-only', '--non-interactive', '--out', downloads,
    ], opts);
    assert.ok(['matched', 'pending'].includes(JSON.parse(restored.stdout.trim()).status));
    assert.equal((await readdir(downloads)).filter(name => name.endsWith('.torrent')).length, 1);
    await previewMigration(admin, output, downloads, dir, common, opts);
    async function connectedCli() {
      const response = await member('/api/mcp/connections');
      assert.equal(response.status, 200);
      return (await response.json()).connections.filter(connection => connection.clientName === 'Trackarr upload CLI');
    }
    const previous = await connectedCli();
    assert.equal(previous.length, 1, 'The tracker lists the active CLI connection');
    await authorizeCli(base, member, common, opts, true);
    const replacement = await connectedCli();
    assert.equal(replacement.length, 1, 'A replacement login retires the previous server connection');
    assert.notEqual(replacement[0].id, previous[0].id);
    assert.ok(!replacement[0].scopes.includes('uploads.create'));
    await run(process.execPath, [bundledCli, 'auth', 'logout', ...common], opts);
    assert.deepEqual(await connectedCli(), [], 'Logout retires the CLI connection on the tracker');
    const loggedOut = JSON.parse(await readFile(profilePath, 'utf8'));
    assert.equal(loggedOut.disabled, true, 'A local marker prevents implicit legacy fallback after logout');
    assert.equal(loggedOut.connection, undefined, 'Confirmed logout removes the saved credentials');
    assert.deepEqual(await profileFiles(), [profileName]);
    const comparison = [bundledCli, output, ...common, '--cross-seed', '--dry-run', '--non-interactive'];
    await assert.rejects(run(process.execPath, comparison, opts), /Authorize this profile first/);
    const explicitLegacy = await run(process.execPath, comparison, {
      ...opts, env: { ...opts.env, TRACKARR_API_KEY: apiKey },
    });
    assert.equal(JSON.parse(explicitLegacy.stdout.trim()).status, 'same');
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}
