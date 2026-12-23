// Announce load: every peer is derived from its index, nothing is kept in memory.
// MODE=populate  one "started" announce per peer (fills the swarms)
// MODE=steady    RATE announces/s for DURATION, cycling through the peers
// MODE=ramp      RATE -> MAX_RATE in steps, to find the breaking point
import { networkSummary, numwant } from './network.js';
import http from 'k6/http';
import exec from 'k6/execution';
import crypto from 'k6/crypto';
import { Counter, Rate, Trend } from 'k6/metrics';

const NUMWANT = numwant(__ENV.NUMWANT);
const USERS = Number(__ENV.USERS);
const TORRENTS = Number(__ENV.TORRENTS);
const PPU = Number(__ENV.PPU || 20);
const PEERS = USERS * PPU;
const SPREAD = __ENV.SPREAD === '1';
// Populate only: peers below this index are already in the swarms
const OFFSET = Number(__ENV.OFFSET || 0);
const BASE = __ENV.TRACKER_URL || 'https://announce.trackarr.localhost';
const MODE = __ENV.MODE || 'steady';
const RATE = Number(__ENV.RATE || 10);
const MAX_RATE = Number(__ENV.MAX_RATE || RATE * 10);
const DURATION = __ENV.DURATION || '300s';
const STEP = __ENV.STEP || '30s';
// Fixed origin: cumulative counters only go up, across runs too
const T0 = 1796000000;

const denied = new Counter('announce_denied');
const okRate = new Rate('announce_ok');
const totalMs = new Trend('announce_total_ms', true);
const WARMUP_MS = Number(__ENV.WARMUP || 0) * 1000;

const scenarios = {
  populate: {
    executor: 'shared-iterations',
    vus: Number(__ENV.VUS || 300),
    iterations: PEERS - OFFSET,
    maxDuration: '60m',
  },
  steady: {
    executor: 'constant-arrival-rate',
    rate: RATE,
    timeUnit: '1s',
    duration: DURATION,
    preAllocatedVUs: Number(__ENV.PREALLOCATED_VUS || Math.min(2000, Math.max(20, RATE))),
    maxVUs: Number(__ENV.MAX_VUS || 4000),
  },
  ramp: {
    executor: 'ramping-arrival-rate',
    startRate: RATE,
    timeUnit: '1s',
    preAllocatedVUs: 2000,
    maxVUs: 6000,
    stages: (() => {
      const steps = Number(__ENV.STEPS || 8);
      const out = [];
      for (let i = 1; i <= steps; i++) {
        const target = Math.round(RATE + ((MAX_RATE - RATE) * i) / steps);
        out.push({ target, duration: '5s' }, { target, duration: STEP });
      }
      return out;
    })(),
  },
};

export const options = {
  scenarios: { [MODE]: scenarios[MODE] },
  insecureSkipTLSVerify: true,
  // A BitTorrent client opens a new connection (and TLS session) for every
  // announce: there is no keep-alive between two announces 10 minutes apart
  noConnectionReuse: MODE !== 'populate' && __ENV.REUSE !== '1',
  hosts: __ENV.CADDY_IP
    ? { 'announce.trackarr.localhost': __ENV.CADDY_IP, 'trackarr.localhost': __ENV.CADDY_IP }
    : {},
  discardResponseBodies: false,
  summaryTrendStats: ['avg', 'med', 'p(90)', 'p(95)', 'p(99)', 'max', 'count'],
  thresholds: { http_req_failed: [], http_req_duration: [] },
};

const hex8 = (s) => parseInt(crypto.md5(s, 'hex').slice(0, 8), 16) / 4294967296;
const binary = (hex) => hex.replace(/../g, '%$&');
const pad = (n, width) => String(n).padStart(width, '0');

export function peerOf(index) {
  const user = Math.floor(index / PPU) + 1;
  const slot = index % PPU;
  // Skewed toward the first torrents: a few big swarms, a long tail
  const r = hex8(`s:${user}:${slot}`);
  // + slot: one account never has two peers in the same swarm (limit: 3)
  const torrent = ((Math.floor(TORRENTS * r * r * r) + slot) % TORRENTS) + 1;
  const infoHash = crypto.md5(`t${torrent}`, 'hex') + crypto.md5(`x${torrent}`, 'hex').slice(0, 8);
  return {
    user,
    passkey: crypto.md5(`pk${user}`, 'hex'),
    infoHash,
    peerId: `-LT0001-${pad(index, 12)}`,
    port: 20000 + (index % 40000),
    seeder: hex8(`r:${index}`) < 0.9,
    ip: `10.${(user >> 16) & 255}.${(user >> 8) & 255}.${user & 255}`,
  };
}

export default function () {
  const position = (exec.scenario.iterationInTest + (MODE === 'populate' ? OFFSET : 0)) % PEERS;
  // Default groups all clients of a member together. Interleave them to
  // exercise more distinct accounts per five-second accounting flush.
  const index = SPREAD ? (position % USERS) * PPU + Math.floor(position / USERS) : position;
  const peer = peerOf(index);
  const elapsed = Math.floor(Date.now() / 1000) - T0;
  const moved = Math.max(0, elapsed) * 20000;
  const query =
    `passkey=${peer.passkey}&info_hash=${binary(peer.infoHash)}&peer_id=${peer.peerId}` +
    `&port=${peer.port}&uploaded=${peer.seeder ? moved : 0}&downloaded=${peer.seeder ? 0 : moved}` +
    `&left=${peer.seeder ? 0 : 500000000}&compact=1&numwant=${NUMWANT}` +
    (MODE === 'populate' ? '&event=started' : '');
  const res = http.get(`${BASE}/announce?${query}`, {
    headers: { 'X-Test-Client': peer.ip, 'User-Agent': 'qBittorrent/5.0.2' },
    tags: { name: 'announce' },
  });
  // A proxy error page or an empty HTTP 200 must never count as a renewal.
  const refused = res.status !== 200 || !res.body ||
    !/^d8:completei[0-9]+e10:incompletei[0-9]+e8:intervali[1-9][0-9]*e5:peers[0-9]+:/.test(res.body);
  if (Date.now() - exec.scenario.startTime < WARMUP_MS) return;
  okRate.add(!refused);
  // Connect + TLS + request: what the client waits for
  totalMs.add(res.timings.connecting + res.timings.tls_handshaking + res.timings.duration);
  if (refused) {
    denied.add(1);
    if (exec.scenario.iterationInTest < 3 || Math.random() < 0.0005) {
      console.log(`invalid announce response (HTTP ${res.status})`);
    }
  }
}

export function handleSummary(data) {
  if (MODE === 'populate') {
    const ok = data.metrics.announce_ok.values;
    const network = networkSummary(data.metrics, 'populate');
    return { stdout: [
      `announce_ok ${(ok.rate * 100).toFixed(2)}% of ${ok.passes + ok.fails}, ${data.metrics.http_reqs.values.rate.toFixed(0)}/s`,
      ...network,
    ].join('\n') + '\n' };
  }
  const t = data.metrics.announce_total_ms ? data.metrics.announce_total_ms.values : null;
  const ok = data.metrics.announce_ok ? data.metrics.announce_ok.values : { rate: 0, passes: 0, fails: 0 };
  const dropped = data.metrics.dropped_iterations ? data.metrics.dropped_iterations.values.count : 0;
  // The target rate can substantially exceed what the generator delivers.
  // The built-in HTTP counter includes warm-up and the final drain.
  const requests = data.metrics.http_reqs?.values ?? { count: 0, rate: 0 };
  const line = t
    ? `announce_total_ms n=${t.count} med=${t.med.toFixed(1)} p95=${t['p(95)'].toFixed(1)} p99=${t['p(99)'].toFixed(1)} max=${t.max.toFixed(0)}`
    : 'announce_total_ms none';
  // Built-in timings cover the whole run, including warm-up. These
  // percentiles describe different samples and must not be added together.
  const p95 = (name) => data.metrics[name]?.values?.['p(95)']?.toFixed(1) ?? 'n/a';
  const result = { stdout: [
    line,
    ...networkSummary(data.metrics, 'announce'),
    `announce_all_p95_ms connect=${p95('http_req_connecting')} tls=${p95('http_req_tls_handshaking')} http=${p95('http_req_duration')}`,
    `announce_ok ok=${(ok.rate * 100).toFixed(2)}% (${ok.fails} failed of ${ok.passes + ok.fails})`,
    `announce_http_reqs ${requests.count} (${requests.rate.toFixed(1)}/s including warm-up and drain)`,
    `announce_dropped ${dropped}`,
  ].join('\n') + '\n' };
  if (__ENV.OUT) result[__ENV.OUT] = JSON.stringify({ announce_total_ms: t, announce_ok: ok, requests: requests.count, dropped });
  return result;
}
