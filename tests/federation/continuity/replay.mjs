// Offline decision exercise. No credentials, network calls or production code.
// Replay observed client timestamps as a synchronized burst, not a closed-loop
// load test: a simulated refusal cannot change a recorded retry schedule.
import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';

const samples = readFileSync(process.argv[2], 'utf8').split('\n')
  .filter(line => line.startsWith('{"client":')).map(line => JSON.parse(line));
const names = ['aria2', 'qBittorrent', 'transmission'];
const traces = names.map(client => {
  function sample(scenario) {
    const matches = samples.filter(row => row.scenario === scenario && row.client === client);
    assert.equal(matches.length, 1);
    const events = matches[0].events;
    assert(events.length || matches[0].stops.primary > 0);
    assert(events.every(e => Number.isInteger(e.ms) && e.ms >= 0 && e.ms < 100000));
    return events;
  }
  const single = sample('single');
  const replicated = sample('replicated');
  assert(single.every(e => e.role === 'primary'));
  const stopsOnly = samples.find(s => s.client === client && s.scenario === 'replicated').stops.replica;
  assert(replicated.some(e => e.role === 'replica' && e.ok) ||
    (client === 'transmission' && !replicated.length && stopsOnly > 0));
  for (const [mode, events] of Object.entries({single, replicated})) {
    const first = role => events.find(e => e.role === role && e.ok)?.ms ?? null;
    const stops = samples.find(s => s.client === client && s.scenario === mode).stops;
    console.log(JSON.stringify({ client, mode, attempts: events.length, stops, backupMs: first('replica'),
      primaryReturnMs: first('primary'), attemptsAfterReturn: events.filter(e => e.ms >= 20000).length }));
  }
  return { single, replicated, replicaStops: stopsOnly };
});
assert(samples.some(s => s.scenario === 'retired' && s.events.some(e => e.role === 'primary' && !e.ok)));

function host(slots, perSecond) {
  return { slots, perSecond, owners: new Map(), buckets: new Map(), served: new Set(), denied: 0 };
}
const sites = { B: host(1000, 250), C: host(3000, 750) };
const assigned = new Map();
function reserve(id, site, torrent, memberAgrees, hostAgrees) {
  const dst = sites[site];
  if (!memberAgrees || !hostAgrees || assigned.has(id) || dst.owners.size >= dst.slots) return false;
  dst.owners.set(id, torrent);
  assigned.set(id, site);
  return true;
}
function request(site, id, torrent, ms, { direct=true, revoked=false, canary=true, fresh=true } = {}) {
  const dst = sites[site];
  if (!direct || !canary || revoked || !fresh || ms >= 30000 ||
      assigned.get(id) !== site || dst.owners.get(id) !== torrent) return 'denied';
  const second = Math.floor(ms / 1000);
  const used = dst.buckets.get(second) ?? 0;
  if (used >= dst.perSecond) {
    dst.denied++;
    return 'overload';
  }
  dst.buckets.set(second, used + 1);
  dst.served.add(id);
  return 'admitted';
}

assert(!reserve(0, 'B', 'release', false, true));
assert(!reserve(0, 'B', 'release', true, false));
const population = 12000;
for (let id = 0; id < population; id++) {
  const selected = id % 4 === 0 ? 'B' : 'C';
  reserve(id, selected, 'release', true, true);
}
assert.equal(assigned.size, 4000);
assert(!reserve(0, 'C', 'release', true, true));
assert.equal(request('C', 0, 'release', 0), 'denied');
assert.equal(request('B', 0, 'other', 0), 'denied');
for (const options of [{ direct:false }, { revoked:true }, { canary:false }, { fresh:false }]) {
  assert.equal(request('B', 0, 'release', 0, options), 'denied');
}
assert.equal(request('B', 0, 'release', 30000), 'denied');
assert.equal(request('B', population, 'release', 0), 'denied');
const primary = new Map();
const returning = new Map();
const attempts = [];
let stopTraffic = 0;
for (let id = 0; id < population; id++) {
  const trace = traces[id % traces.length];
  const destination = assigned.get(id);
  if (destination) stopTraffic += trace.replicaStops;
  const events = destination ? trace.replicated : trace.single;
  for (const event of events) {
    if (event.role === 'primary') {
      if (event.ok) {
        primary.set(id, 'A');
        const second = Math.floor(event.ms / 1000);
        returning.set(second, (returning.get(second) ?? 0) + 1);
      }
    } else {
      assert(destination);
      attempts.push({ ms:event.ms, id, destination });
    }
  }
}
let expired = 0;
for (const { ms, id, destination } of attempts.sort((a,b) => a.ms - b.ms)) {
  if (request(destination, id, 'release', ms) === 'denied') expired++;
}
console.log(JSON.stringify({ population, noReservation: population - assigned.size, attempts: attempts.length, stopTraffic,
  expired, primaryAfterReturn: primary.size, peakReturning: Math.max(0, ...returning.values()) }));
for (const [site, dst] of Object.entries(sites)) {
  assert(dst.owners.size <= dst.slots && dst.served.size <= dst.slots);
  const peak = Math.max(...dst.buckets.values());
  assert(peak <= dst.perSecond && dst.denied > 0);
  for (const id of dst.served) assert.equal(assigned.get(id), site);
  console.log(JSON.stringify({site, slots: dst.slots, peak, distinctSessions: dst.served.size,
    accepted: [...dst.buckets.values()].reduce((a,b) => a+b, 0), overload: dst.denied}));
}
// The helper has no credit ledger and never issues a second reservation.
for (const id of sites.B.served) assert(!sites.C.served.has(id));
// Separate outage. A withdrawal decided at A at 10 s but invisible to B
// is indistinguishable from ongoing consent until freshness expires.
sites.B = host(1, 1);
assigned.clear();
assert(reserve(0, 'B', 'release', true, true));
assert.equal(request('B', 0, 'release', 29999), 'admitted');
assert.equal(request('B', 0, 'release', 30000), 'denied');
assert.equal(request('B', 0, 'release', 600000), 'denied');
console.log('NO-GO: an unseen withdrawal at 10s still admits at 29.999s. No refresh during outage.');
