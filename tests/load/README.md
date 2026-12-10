# Load tests

The tooling of the load audit behind the [Server Sizing](../../doc/guide/server-sizing.md) guide. It plays, against a real install, the traffic of a tracker of a given size: announces, open browser tabs, logins and Torznab requests.

**Only against a disposable test server.** It fills the database with fake accounts and changes Caddy so that the client address comes from a header.

## What is here

| File | Role |
| --- | --- |
| `prepare-server.sh` | Test-only Caddy change (one IP per simulated member), pulls k6 |
| `seed.sql`, `seed.sh` | Fake data, additive: `./seed.sh 1 1000` then `./seed.sh 1001 10000` |
| `reset.sh` | Empties the seeded tables |
| `k6/announce.js` | Announces. `MODE=populate` fills the swarms, `MODE=steady` plays a rate with one new HTTPS connection per announce, as clients do |
| `k6/load.js` | Open tabs (requests recorded from a real browser, see `recorded-traffic.txt`), logins, Torznab, and announces on kept-alive connections |
| `k6/login-burst.js`, `freeze-repro.sh` | The connection pool freeze fixed in December 2026, as a regression check |
| `run.sh` | One measured run: pins the stack to N cores, samples CPU and memory, prints latencies |
| `k6.sh`, `sample.sh`, `snapshot.sh`, `steps.py`, `psql.sh` | Helpers used by the above |
| `record-traffic.mjs` | Records what a browser sends per page (needs Playwright), to refresh the scenario after a UI change |
| `k6/endpoint.js` | One URL at a fixed rate, to see what a single endpoint costs |
| `profile-summary.py` | Where the CPU time of a Node.js profile goes (`--cpu-prof`), by module and by function |

## Run it

On a fresh Ubuntu VM with 8 or more cores, install Trackarr with a domain ending in `.localhost` (Caddy then issues its own certificate):

```bash
DOMAIN=trackarr.localhost ACME_EMAIL=ops@example.test MONITORING_PASSWORD=change-me-123 \
  BACKUP_ENABLED=false MONERO_ENABLED=false sudo ./scripts/install.sh --yes
```

Then, from this folder on the server:

```bash
sudo ./prepare-server.sh --yes-this-is-a-test-server
sudo ./seed.sh 1 10000                      # 10,000 members, 20,000 torrents
sudo ./k6.sh announce.js populate USERS=10000 TORRENTS=20000 MODE=populate VUS=30

# 10,000 members on a 2-core server: 333 announces/s, 500 tabs, logins, Torznab
sudo ./run.sh t10k 2 USERS=10000 ANN_RATE=333 WEB_VUS=500 WEB_RAMP=120s WARMUP=140 \
  DURATION=320s LOGIN_PER_MIN=100 TORZNAB_PER_MIN=133
```

`run.sh <name> <cores>` gives the stack the first `<cores>` cores and the generator the others. Results go to `out/`. Useful parameters:

| Parameter | Meaning |
| --- | --- |
| `USERS` | Seeded members the load is spread over (torrents: twice as many) |
| `ANN_RATE` | Announces per second on kept-alive connections (cheap for the generator) |
| `ANN` | Announces per second from a second generator, one new TLS connection each (realistic, costs the generator about one core per 1,000) |
| `WEB_VUS`, `WEB_RAMP` | Open tabs, and how long they take to open (keep logins under 10 per second) |
| `WARMUP` | Seconds left out of the figures (tabs opening, first logins) |
| `LOGIN_PER_MIN`, `TORZNAB_PER_MIN` | Extra logins and Torznab requests |
| `WEB_STAGES`, `STEP_S`, `STEPS` | A ramp instead of a plateau, with figures per step |
| `THINK_MIN`, `THINK_MAX`, `SHOUT_SHARE`, `SESSION_CLICKS` | The browsing model: seconds between clicks, share of tabs showing the shoutbox, clicks before a full page reload |
| `SHOUT_POLL=0` | Turn the shoutbox polling off, to see what it costs |
| `SHOUT_PUSH=1`, `SHOUT_POST_PER_MIN` | Tabs keep the shoutbox event stream instead of polling; messages posted per minute by a few members (use `K6_LOG=none`: each stream given up logs a timeout) |
| `EP_STATS=1` | Latency of every endpoint, most expensive first |

## Load model

Per member: 20 peers, 2 torrents, 5 % with a tab open at peak, one announce per peer every `TRACKER_INTERVAL` (600 s). A tab clicks every 20 to 40 seconds and, when it shows the shoutbox, polls it every 4 seconds like the real page. Change the parameters above to match a real tracker.

## Reading a run

The targets used by the audit: 95 % of pages under 500 ms, less than 1 % of errors, no container killed (`dmesg | grep -i "out of memory"`). The generator's own CPU is printed apart: when it reaches its cores, the run measures the generator, not the server.

Figures taken in the first minutes after a container starts are not reliable (cold caches, code not yet optimized by Node.js): run a short load first, then measure.

Peers expire 30 minutes after their last announce: populate again after a long pause, and after any restart of the tracker.
