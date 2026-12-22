import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { setTimeout as sleep } from 'node:timers/promises';
import bencode from 'bencode';
import { personalizeAnnounce, trackerBackupUrls } from '../../../server/utils/announce';

const [client, scenario] = process.argv.slice(2);
const replicated = scenario === 'replicated' || scenario === 'warm';
const commands = {
  aria2: ['aria2c', '--no-conf', '--enable-dht=false', '--enable-dht6=false', '--enable-peer-exchange=false',
    '--bt-enable-lpd=false', '--listen-port=6881', '--check-integrity=true', '--file-allocation=none', '--dir=/tmp'],
  transmission: ['transmission-cli', '-M', '-et', '-g', '/tmp/config', '-p', '6881', '-w', '/tmp'],
  qBittorrent: ['qbittorrent-nox', '--confirm-legal-notice'],
};
const secret = randomBytes(16).toString('hex');
const servers = [];
const events = [];
const stops = { primary: 0, replica: 0, afterReturn: 0 };
let start = 0;
async function endpoint(role) {
  const server = createServer((req, res) => {
    const url = new URL(req.url, 'http://127.0.0.1');
    assert(role !== 'partner', 'foreign endpoint contacted');
    if (url.pathname !== '/announce') { res.writeHead(404); res.end(); return; }
    assert(url.searchParams.get('passkey') === secret, 'incorrect personalization');
    const ms = Math.round(performance.now() - start);
    const ok = scenario !== 'retired' && (role === 'primary'
      ? ms >= 20_000 || (scenario === 'warm' && ms < 8000) : ms < 45_000);
    if (ms < 100_000) {
      if (url.searchParams.get('event') === 'stopped') {
        stops[role]++;
        if (ms >= 20_000) stops.afterReturn++;
      } else events.push({ ms, role, ok });
    }
    if (!ok) { res.writeHead(scenario === 'retired' ? 410 : 503); res.end(); return; }
    res.end(bencode.encode({ interval: 5, 'min interval': 3, peers: Buffer.alloc(0), incomplete: 0, complete: 0 }));
  });
  // Fixed endpoints across runs. Each client owns a separate loopback namespace.
  await new Promise(resolve => server.listen(18080 + servers.length, '127.0.0.1', resolve));
  servers.push(server);
  return 'http://127.0.0.1:' + server.address().port + '/announce';
}
const primary = await endpoint('primary');
const replica = await endpoint('replica');
const partner = await endpoint('partner');
const info = { name: 'sample.bin', private: 1, length: 16384, 'piece length': 16384,
  pieces: createHash('sha1').update(Buffer.alloc(16384, 73)).digest() };
const torrent = { info, announce: partner };
if (replicated || scenario === 'one-tier') torrent['announce-list'] = [[partner]];
personalizeAnnounce(torrent, primary, trackerBackupUrls(replicated ? replica : ''), secret);
if (scenario === 'single' || scenario === 'retired') assert(!('announce-list' in torrent));
assert(!Buffer.from(bencode.encode(torrent)).includes(partner));
writeFileSync('/tmp/input.torrent', bencode.encode(torrent));
const [command, ...args] = commands[client];
start = performance.now();
const child = spawn(command, [...args, '/tmp/input.torrent'], { stdio: ['ignore', 'ignore', 'pipe'] });
const diagnostics = new Set();
child.stderr.on('data', chunk => {
  for (const word of chunk.toString().match(/no trackers|invalid|unreachable|refused|timeout|failed|error|denied/gi) ?? []) {
    diagnostics.add(word.toLowerCase());
  }
});
try {
  for (let second = 0; second < (scenario === 'retired' ? 10 : 100); second++) {
    await sleep(1000);
    assert(child.exitCode === null && child.signalCode === null, client + ' exited');
    if (second === 14) console.log('Initial', client, scenario, events.length);
  }
  console.log(JSON.stringify({ client, scenario, events, stops, diagnostics: [...diagnostics] }));
  assert(events.some(e => e.role === 'primary' && !e.ok) || stops.primary > stops.afterReturn,
    client + ' never contacted the primary during outage');
  if (!replicated) {
    assert(events.every(e => e.role === 'primary') && !stops.replica);
  } else if (client === 'transmission' && scenario === 'replicated' && !events.length && stops.replica > 0) {
    // A real negative result: the client switched tiers only for event=stopped.
    // Never treat it as a working fallback or an admitted session.
    console.log('NO-GO Transmission cold start: only stop notifications reached the replica');
  } else {
    if (scenario === 'warm') assert(events.some(e => e.role === 'primary' && e.ok && e.ms < 8000));
    assert(events.some(e => e.role === 'replica' && e.ok), client + ' never reached the replica');
  }
} finally {
  child.kill();
  for (const server of servers) server.close();
}
