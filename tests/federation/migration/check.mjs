import { spawn } from 'node:child_process';
import { mkdirSync, writeFileSync, readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { createHash } from 'node:crypto';
import { setTimeout as sleep } from 'node:timers/promises';
import assert from 'node:assert/strict';
import bencode from 'bencode';
import { prepareSeed } from '../../../shared/utils/release/crossSeed';

const old = 'https://old.invalid/announce?passkey=old-private';
const apiKey = 'tk_' + 'a'.repeat(40);
const root = '/tmp/library';
mkdirSync(root);
mkdirSync('exports');
const client = spawn('qbittorrent-nox', ['--confirm-legal-notice', '--webui-port=8080']);
let output = '';
for (const stream of [client.stdout, client.stderr]) stream.on('data', chunk => { output += chunk; });
const api = 'http://127.0.0.1:8080/api/v2/';
async function until(fn, label) {
  for (let i = 0; i < 600; i++) {
    const value = await fn();
    if (value) return value;
    await sleep(100);
  }
  throw new Error('Timeout ' + label);
}
const password = await until(() => output.match(/session:\s+(\S+)/)?.[1], 'WebUI startup');
const headers = { Referer: 'http://127.0.0.1:8080/' };
async function qb(path, body) {
  const response = await fetch(api + path, { method: body ? 'POST' : 'GET', body, headers });
  assert.equal(response.status, 200, path);
  return response;
}
const login = await qb('auth/login', new URLSearchParams({ username: 'admin', password }));
headers.Cookie = login.headers.get('set-cookie').split(';')[0];
console.log('Real client', await (await qb('app/version')).text());
const entries = [];
const data = Buffer.alloc(8192, 77);
const server = createServer(async (req, res) => {
  assert.equal(req.headers.authorization, 'Bearer ' + apiKey);
  assert(!req.headers.cookie);
  if (req.url === '/api/upload-assistant/config') return res.end(JSON.stringify({ announceUrl: announce }));
  if (req.url === '/api/torrents/matches') {
    let raw = '';
    for await (const chunk of req) raw += chunk;
    const { hashes, fingerprints } = JSON.parse(raw);
    assert.deepEqual(Object.keys(JSON.parse(raw)), ['hashes', 'fingerprints']);
    assert(hashes.length <= 200 && hashes.every(h => /^[a-f0-9]{40}$/.test(h)));
    assert(fingerprints.every(h => /^[a-f0-9]{64}$/.test(h)));
    const matches = entries.filter(e => e.id !== 5 && (hashes.includes(e.hash) || fingerprints.includes(e.fingerprint)));
    return res.end(JSON.stringify(matches.map(e => ({ hash: e.hash, fingerprint: e.fingerprint, approved: e.id !== 4 }))));
  }
  const entry = entries.find(e => req.url === '/api/torrents/' + e.hash + '/download');
  assert(entry && entry.id <= 2);
  console.log('Checking destination access for sample', entry.id);
  if (interrupt && entry.id === 1) { res.writeHead(503); return res.end(); }
  res.end(bencode.encode({ info: entry.info, announce, 'announce-list': [[old]] }));
});
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
const base = 'http://127.0.0.1:' + server.address().port;
let announce = base + '/announce?passkey=fresh-private';
let interrupt = false;
for (let id = 0; id < 500; id++) {
  const name = 'sample-' + id + '.bin';
  const info = { name, private: 1, source: 'old', length: data.length, 'piece length': 16384,
    pieces: createHash('sha1').update(data).digest() };
  const exported = bencode.encode({ info, announce: old });
  writeFileSync('exports/' + String(id).padStart(3, '0') + '.torrent', exported);
  if (id !== 3) writeFileSync(root + '/' + name, data);
  const target = id === 2 ? { ...info, source: 'new' } : info;
  const { hash, fingerprint } = prepareSeed(bencode.encode({ info: target }), 'rescue', '');
  entries.push({ id, info: target, hash, fingerprint });
  const url = id === 1 ? base + '/announce?passkey=stale-private' : id >= 6 ? announce : old;
  const form = new FormData();
  form.append('torrents', new Blob([bencode.encode({ info, announce: url })]), id + '.torrent');
  form.append('savepath', root);
  form.append('stopped', 'true');
  // Seed the already migrated fixtures directly. Check all six edge cases on disk.
  form.append('skip_checking', id >= 6 ? 'true' : 'false');
  await qb('torrents/add', form);
}
const list = async () => (await qb('torrents/info')).json();
async function settled(expected) {
  let count = 0;
  await until(async () => {
    const tasks = await list();
    if (++count % 50 === 1) console.log('Checking', JSON.stringify(Object.fromEntries(
      Object.entries(Object.groupBy(tasks, t => t.state)).map(([k, v]) => [k, v.length]))));
    return tasks.length === expected && tasks.filter(t => t.progress === 1 && t.state === 'stoppedUP').length === expected - 1;
  }, 'checking ' + expected + ' tasks');
}
await until(async () => (await list()).length === 500, 'initial add');
await qb('torrents/recheck', new URLSearchParams({ hashes: (await list()).filter(t => /^sample-[0-5]\.bin$/.test(t.name)).map(t => t.hash).join('|') }));
await settled(500);
console.log('500 stopped tasks, 494 preconfigured, six edge cases checked on disk');
async function cli(code, failed = false) {
  const args = ['public/tools/trackarr-upload.mjs', './exports', '--migrate', '--from', 'https://old.invalid', '--url', base];
  if (code) args.push('--confirm', code);
  const child = spawn('node', args, { env: { ...process.env, TRACKARR_API_KEY: apiKey, QBITTORRENT_USERNAME: 'admin', QBITTORRENT_PASSWORD: password } });
  let log = '', err = '';
  child.stdout.on('data', chunk => { log += chunk; });
  child.stderr.on('data', chunk => { err += chunk; });
  const status = await new Promise(resolve => child.on('close', resolve));
  for (const secret of [apiKey, password, 'passkey', 'http', 'sample-', '/tmp/', 'private']) assert(!(log + err).includes(secret));
  const rows = log.trim().split('\n').filter(Boolean).map(line => JSON.parse(line));
  const counts = {};
  for (const r of rows) counts[r.action] = (counts[r.action] ?? 0) + 1;
  console.log(code ? 'Apply' : 'Preview', JSON.stringify(counts), 'exit', status);
  if (status) console.log(err.trim());
  assert.equal(status, failed ? 1 : 0, err);
  assert.equal(rows.filter(r => r.phase === 'preview').length, 500);
  return { counts, code: err.match(/--confirm (\w+)/)?.[1] };
}
const preview = await cli();
assert.deepEqual(preview.counts, { replace: 1, rotate: 1, add: 1, incomplete: 1, pending: 1, missing: 1, 'already-present': 494 });
assert(preview.code);
const original = announce;
announce = base + '/announce?passkey=changed-during-review';
assert(!(await cli(preview.code, true)).counts['recheck-requested']);
announce = original;
interrupt = true;
assert.equal((await cli(preview.code, true)).counts['recheck-requested'], 1);
await settled(500);
interrupt = false;
const resume = await cli();
assert.equal(resume.counts['already-present'], 495);
assert(resume.code && resume.code !== preview.code);
assert.equal((await cli(resume.code)).counts['recheck-requested'], 2);
await settled(501);
const final = await cli();
assert(!final.code);
assert.equal(final.counts['already-present'], 497);
const tasks = await list();
for (const entry of entries.slice(0, 3)) {
  const task = tasks.find(t => t.hash === entry.hash);
  assert.equal(task.save_path, root);
  assert.equal(task.downloaded, 0);
  assert.deepEqual(readFileSync(root + '/' + entry.info.name), data);
  const trackers = await (await qb('torrents/trackers?hash=' + entry.hash)).json();
  assert(trackers.filter(t => t.tier >= 0).length === 1 && trackers.some(t => t.url === announce));
}
console.log('OK 501 unique tasks, new targets stopped at 100%, same paths and bytes, zero downloaded, no secret in reports');
server.close();
client.kill();
