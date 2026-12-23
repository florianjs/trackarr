# Load tests

The tooling of the load audit behind the [Server Sizing](../../doc/guide/server-sizing.md) guide. It plays, against a real install, the traffic of a tracker of a given size: announces, open browser tabs, logins and Torznab requests.

To know what your own server can hold, run `scripts/capacity-test.sh`: it needs none of the steps below and leaves an existing install alone.

**The rest is only for a disposable test server.** It fills the database with fake accounts and changes Caddy so that the client address comes from a header.

## What is here

| File | Role |
| --- | --- |
| `capacity.py`, `capacity.yml` | The one-command estimate of `scripts/capacity-test.sh`, on a throwaway stack. See the [guide](../../doc/guide/load-testing.md#capacity-test). Tests: `python3 -m unittest test_capacity` from this folder. |
| `edge/run.sh` | Compare HTTPS reverse proxies against a fixed private response with no live tracker or public listener. |
| `prepare-server.sh` | Test-only Caddy change (one IP per simulated member), pulls k6 |
| `seed.sql`, `seed.sh` | Fake data, additive: `./seed.sh 1 1000` then `./seed.sh 1001 10000` |
| `active-history.sql` | Optional outstanding seed-time obligations matching the k6 peers. Use after seeding the full fixture. |
| `web2.yml` | Optional Compose override to compare one and two Nuxt processes on a disposable install. |
| `history-layout.sql` | Compare native UUID keys and text on four rolled-back copies of the active-history fixture. |
| `phases.py` | Compute p95 across whole phases using the individual k6 CSV samples tagged by step. |
| `reset.sh` | Empties the seeded tables |
| `k6/announce.js` | Announces. `MODE=populate` fills the swarms, `MODE=steady` plays a rate with one new HTTPS connection per announce, as clients do |
| `k6/load.js` | Open tabs (requests recorded from a real browser, see `recorded-traffic.txt`), logins, Torznab, and announces on kept-alive connections |
| `k6/login-burst.js`, `freeze-repro.sh` | The connection pool freeze fixed in December 2026, as a regression check |
| `run.sh` | One measured run: pins the stack to N cores, samples CPU and memory, prints latencies |
| `k6.sh`, `sample.sh`, `snapshot.sh`, `steps.py`, `psql.sh` | Helpers used by the above |
| `record-traffic.mjs` | Records what a browser sends per page (needs Playwright), to refresh the scenario after a UI change |
| `k6/endpoint.js` | One URL at a fixed rate, to see what a single endpoint costs |
| `profile-summary.py` | Where the CPU time of a Node.js profile goes (`--cpu-prof`), by module and by function |
| `torrent-download.ts` | Local comparison of .torrent personalization for single files and large packs |

## Local .torrent download benchmark

Run `node --import tsx tests/load/torrent-download.ts` from the repository root with dependencies installed. This comparison runs in memory and needs no server. The k6 fixture in `seed.sql` uses the same 161-byte file for every torrent to keep database size down. Use this separate benchmark to measure the cost of large piece tables and file lists.

Each synthetic torrent describes 1 GiB of data. The script checks byte-for-byte equality with the previous decode, personalize and re-encode path. It then alternates the order of the two implementations, discards a warm-up round and reports the median of five batch averages in milliseconds per download.

Median timings across three runs on macOS arm64 with Node 26.15.1 follow. They exclude authentication, PostgreSQL, HTTP and network transfer.

| Files | Piece size | .torrent bytes | Previous (ms) | Current (ms) |
| ---: | ---: | ---: | ---: | ---: |
| 1 | 1 MiB | 20,628 | 0.0116 | 0.0057 |
| 1 | 16 KiB | 1,310,868 | 0.2248 | 0.0574 |
| 1,024 | 1 MiB | 69,683 | 1.8279 | 0.0969 |
| 8,192 | 1 MiB | 412,723 | 16.3550 | 0.7051 |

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
| `PREALLOCATED_VUS`, `MAX_VUS` | Initial and maximum workers for the separate steady announce generator. Check `announce_http_reqs` for actual throughput including warm-up and drain, and `announce_dropped` for missed starts. |
| `SPREAD=1` | Interleave members in the separate announce generator so the five-second accounting batches touch more accounts. Use the same `PPU` (peers per user, default 20) during population and renewal. |
| `WEB_URL` | HTTPS origin. A comma-separated list of local SSH forwards to the same test site distributes browser VUs over tunnels. Extra logins and Torznab use the first origin. |
| `WEB_VUS`, `WEB_RAMP` | Open tabs, and how long they take to open (keep logins under 10 per second) |
| `WARMUP` | Seconds left out of the figures (tabs opening, first logins) |
| `LOGIN_PER_MIN`, `TORZNAB_PER_MIN` | Extra logins and Torznab requests |
| `WEB_STAGES`, `STEP_S`, `STEPS` | A ramp instead of a plateau, with figures per step |
| `THINK_MIN`, `THINK_MAX`, `SHOUT_SHARE`, `SESSION_CLICKS` | The browsing model: seconds between clicks, fraction of navigation choices forced to the shoutbox in addition to the usual 4%, clicks before a full page reload |
| `SHOUT_POLL=0` | Turn the shoutbox polling off, to see what it costs |
| `EP_STATS=1` | Latency of every endpoint, most expensive first |

When running a separate HTTPS generator, `announce_all_p95_ms` reports the individual p95 values for connecting, negotiating TLS and sending the HTTP request through receiving the response. These built-in metrics include warm-up. Do not add the percentiles. Use `announce_total_ms` for the end-to-end distribution after warm-up.

If connection times climb under sustained load, repeat with `K6_WIDE_PORTS=1` in the **environment** of `k6.sh` or `run.sh` (for example, `sudo env K6_WIDE_PORTS=1 ./run.sh ...`). This sets the local port range to 1024–65535 inside the separate announce generator's network namespace only. Record which range you used. Leave the host and server containers unchanged.

### Extra scenarios

For more accounting work, run this from the repository root **only on the disposable test install**, after `seed.sh 1 10000`. The [active history fixture](active-history.sql) reproduces the k6 hash distribution, excludes leechers, keeps existing history intact and adds pending obligations. Wait at least 30 seconds if the tracker has already cached history. Use `SPREAD=1` with `ANN` to spread renewals over accounts. Check that the counters of updated rows on `hnr_tracking` actually rise.

```bash
docker exec -i trackarr-db sh -c 'PGPASSWORD=$POSTGRES_PASSWORD psql -U "$POSTGRES_USER" -d "$POSTGRES_DB" -v users=10000 -v torrents=20000 -v ppu=20' < tests/load/active-history.sql
```

To test two Nuxt processes on the same host, start with a healthy disposable install. The [Compose override](web2.yml) [inherits the main app configuration](https://docs.docker.com/compose/how-tos/multiple-compose-files/extends/) and Caddy uses [least_conn](https://caddyserver.com/docs/caddyfile/directives/reverse_proxy#load-balancing). Both processes use the same session secret and database. Only the first runs migrations. The Rust tracker stays single-instance.

```bash
docker compose -f docker-compose.prod.yml -f tests/load/web2.yml up -d --no-build app2 caddy
```

For the rest of that experiment, always pass both files to Compose. To return to one process, recreate Caddy with just the main file and remove the test replica.

```bash
docker compose -f docker-compose.prod.yml up -d --no-deps --force-recreate caddy
docker compose -f docker-compose.prod.yml -f tests/load/web2.yml rm -sf app2
```

The installer does not enable this override. Budget a second app heap, connection pool and background jobs. Process-local caches may see changes at different times, including IP bans (30 seconds) and settings (60 seconds). Validate invalidation, jobs and operational procedures before using multiple processes beyond a test.

## Load model

Per member: 20 peers, 2 torrents, 5 % with a tab open at peak, one announce per peer every `TRACKER_INTERVAL` (600 s). A tab clicks every 20 to 40 seconds and, when it shows the shoutbox, polls it every 4 seconds, backing off to 8 and 12 seconds after 5 and 10 quiet checks. Change the parameters above to match a real tracker.

## Reading a run

The targets used by the audit: 95 % of pages under 500 ms, less than 1 % of errors, no container killed (`dmesg | grep -i "out of memory"`). The generator's own CPU is printed apart: when it reaches its cores, the run measures the generator, not the server.

Figures taken in the first minutes after a container starts are not reliable (cold caches, code not yet optimized by Node.js): run a short load first, then measure.

Peers expire 30 minutes after their last announce: populate again after a long pause, and after any restart of the tracker.

## Announce bandwidth

Run `python3 tests/load/announce-network.py` from the repository root with k6, OpenSSL and a TLS 1.3 capable Python. It starts temporary loopback HTTP/1.1 servers and generates a one-day local certificate. Each run targets 50 new connections/s for two seconds. A synthetic response with fixed counts contains either 50 compact IPv4 peers or none. It isolates connection costs and excludes the production proxy, tracker and database.

| Protocol | Requested peers | Server receives (B/request) | Server sends (B/request) |
| --- | ---: | ---: | ---: |
| HTTP | 50 | 339.1 | 455.0 |
| HTTP | 0 | 338.1 | 152.0 |
| HTTPS | 50 | 1,972.1 | 1,731.9 |
| HTTPS | 0 | 1,970.9 | 1,429.0 |

On macOS arm64 with k6 2.4.0 and Python 3.12 / OpenSSL 3.0.11, TLS added about 1,633 incoming and 1,277 outgoing bytes per request. All four runs had 100–101 successful requests and no dropped iterations. The 303-byte outbound difference includes 300 bytes of IPv4 addresses and ports plus length fields. Only announces that previously returned unnecessary addresses benefit from the zero-peer fix. Real peer counts, certificates, TLS resumption and clients vary.

For a **disposable installation** with active swarms, repeat the same steady run at `NUMWANT=50` and `NUMWANT=0`, then repeat with `REUSE=1` to measure the effect of connection reuse. Compare accepted requests, missed starts and latency alongside bytes. For a before/after comparison of the tracker fix, use `NUMWANT=0` on both builds with the same peer population. After seeding 10,000 accounts and populating the swarms, run these examples from `tests/load`.

```bash
./run.sh peers50 4 USERS=10000 ANN=100 NUMWANT=50 DURATION=60s
./run.sh peers0 4 USERS=10000 ANN=100 NUMWANT=0 DURATION=60s
```

- The `network` lines use k6 counters over the entire run, including warm-up, failed requests and drain. Server input is k6 data sent. Output is k6 data received. Use the steady announce generator's `in_B/req` and `out_B/req` in the server budget calculator. The mixed generator includes a combined line and a breakdown by scenario. Avoid adding the combined line to its parts.
- `out/<run>.network.csv` records cumulative RX and TX bytes by container on Linux hosts with readable `/proc/<pid>/net/dev`. The summary gives time-weighted averages and the highest sampled interval in Mbit/s over the sampling window, typically at five-second resolution. It skips loopback, host networking, counter resets and restarts. Internal traffic appears at both ends of a connection. Use these samples for diagnosis only. Provider traffic should be measured at the public interface.

### Tracker and Caddy

Run `announce-stack.sh` with a local tracker image. It creates a separate Docker network, a temporary PostgreSQL schema with synthetic accounts, Redis, the Rust tracker and Caddy with a local certificate. Only the HTTPS port is published on loopback. The script stops its own containers on exit. Use a local Docker context, k6, curl, OpenSSL and Python 3.

From the repository root, run the following. On a Linux host with readable container network counters you can omit `TRACKARR_STATS_SOCKET`. For a Docker VM, set it to the active local daemon's Unix socket to read [Docker network statistics](https://docs.docker.com/reference/api/engine/version/v1.47/) from the host. The sampler uses one-shot reads with API v1.47. Keep the socket on the host.

```bash
docker pull postgres:17-alpine
docker pull redis:7-alpine
docker pull caddy:2.11.9-alpine
git archive 9ffc66e:tracker | docker build -t tracker-net:before -
docker build -t tracker-net:after tracker
export TRACKARR_STATS_SOCKET="$(docker context inspect --format '{{.Endpoints.docker.Host}}' | sed 's|^unix://||')"
for image in tracker-net:before tracker-net:after; do
  bash tests/load/announce-stack.sh "$image" 1
  bash tests/load/announce-stack.sh "$image" 3000
done
```

On macOS arm64 with Linux containers, k6 2.4.0 populated **3,000 peers**, one per account. The first case puts everyone on one torrent. The second uses the generator's skewed distribution over a catalogue of 3,000 torrents. Each case then ran two 10-second windows at 100 announces/s with fresh HTTP/1.1 connections over TLS. The eight windows completed 8,005 requests with no refusals or dropped iterations.

| Catalogue | Requested peers | Outbound B/request before | Outbound B/request after |
| --- | ---: | ---: | ---: |
| 1 torrent | 0 | 3,003.8 | 2,702.3 |
| 1 torrent | 50 | 3,003.1 | 3,004.2 |
| 3,000 torrents | 0 | 2,714.7 | 2,695.6 |
| 3,000 torrents | 50 | 2,713.3 | 2,712.1 |

For `numwant=0`, omitting 50 unnecessary IPv4 peers saved about 10% on the busy torrent. In the distributed case the saving was about 0.7% because many lists were already short or empty. The 50-peer controls differed by under two bytes across builds. Each stack received a new local certificate, so expect minor differences between runs.

The [budget calculator](../../doc/guide/server-costs.md) rounds the busy torrent's 50-peer result to 2,011 bytes in and 3,004 bytes out. At 100/s, k6 received 2.40 Mbit/s from Caddy. Caddy's own container averaged 3.17 Mbit/s outbound and peaked at 3.26 Mbit/s across roughly two-second samples, including internal traffic. The measurements exclude website activity. These short runs establish bytes per request, not server capacity or a monthly bill.

## Local performance comparison, 20 December 2026

Compared with `fa896f0` using production builds and disposable PostgreSQL 17 and Redis 7 containers. The client and services shared one machine. These short HTTP tests measure individual workloads. The separate HTTPS test below measures combined traffic on a VPS.

### Web

Seed 50,000 accounts with `seed.sql` and 100,000 torrents. For torrent number `n`, set the Redis swarm to `n % 105` seeders and `n % 5` leechers, and the completed counter to `n % 271`. Use separate sessions and client addresses. Leave at least one rate-limit window between runs.

| Workload | Baseline | Optimized |
| --- | ---: | ---: |
| 16 members refreshing the sidebar, 20 rounds each, p95 | 28.7 ms | 21.6 ms |
| Sidebar refreshes per second | 983 | 1,501 |
| First page sorted by seeders, cold | 621 ms | 238 ms |
| Same page requested by two other members | 152 / 139 ms | 7 / 6 ms |
| Four simultaneous requests sorting by leechers, time until all complete | 450 ms | 244 ms |

The sidebar measurement batches notices and unread requests together on the baseline. The new notices response includes both and the freeleech banner. A visible tab polls every 30 seconds. Navigation no longer triggers those requests. The live sort uses the default page size of 20. The benchmark build cached ranked pages for five seconds. After review, only in-flight rankings are shared. Each new lookup after completion recomputes the total. The app still checks visibility before serving details and bypasses sharing for members with pending uploads. Sequential live sorts may now cost more than in this benchmark.

### Tracker

Run `k6/announce.js` with `MODE=populate USERS=5000 TORRENTS=10000 PPU=20 VUS=48` three times against each fresh tracker process, then send SIGTERM with snapshots enabled. Repeat in reverse order. All 1.2 million announces succeeded. Average process measurements per 300,000 announces, including shutdown, were as follows.

| Measurement | Baseline | Optimized |
| --- | ---: | ---: |
| Tracker CPU time | 14.83 s | 13.53 s |
| Resident memory after the first pass | 60.1 MiB | 64.7 MiB |
| Resident memory after the third pass | 127.1 MiB | 125.6 MiB |
| Peak resident memory including snapshot | 170.2 MiB | 126.6 MiB |

The largest memory saving comes at shutdown. The tracker streams the snapshot and stores the seed time clock with each swarm's owner counts. The first pass pays for the clock before the first renewal. Both binaries restored all 100,000 peers from the other version's snapshot.

## HTTPS proxy comparison, 21 December 2026

On a disposable Linux host with Docker, cgroup v2, OpenSSL and five logical CPUs, run `bash tests/load/edge/run.sh`. The script starts an internal Docker network with no published ports. The proxy configurations are benchmark fixtures. They omit production controls such as automatic certificate renewal and should never be deployed. Adjust `PROXY_CPUS`, `CLIENT_CPUS` and `ORIGIN_CPU` to select CPU sets, and `RATE`, `SECONDS_PER_RUN` and `REPEATS` to adjust the workload.

On the shared Xeon E5-2680 v2 VPS, k6 1.4.2 opened a new HTTPS connection per request. Each proxy had CPUs 0–1, the client had CPUs 2–3 capped at 1.75 cores and an Nginx origin on CPU 4 returned the same valid, empty peer list. All proxies used the same temporary certificate. Caddy used the project's tracker route with the success header that suppresses accepted-request logs. The other proxies had access logs disabled.

After three seconds of warm-up per proxy we rotated the starting order across three 20-second rounds at 333/s. CPU is the median cgroup `usage_usec` delta divided by elapsed target time. The latency column gives the range of run p95s, including connection setup.

| Proxy | CPU (vCPUs) | p95 range | Missed starts |
| --- | ---: | ---: | ---: |
| Caddy 2.11.9 | 0.90 | 7.6–13.1 ms | 0 |
| Nginx 1.28 | 0.67 | 7.5–100.4 ms | 17 |
| HAProxy 3.2 | 0.72 | 7.8–8.4 ms | 0 |

All sent requests returned valid responses. The final Nginx run missed 17 starts. The script flags a missed start with a nonzero exit code. This comparison excludes the tracker and database and measures complete proxy configurations. It does not isolate a particular TLS operation or establish sustained capacity.

## Mixed HTTPS load on a shared VPS, 20 December 2026

Production builds with the local changes on top of `fa896f0`. The test ran in a separate Docker network with synthetic data. Caddy, Nuxt, Rust, PgBouncer, PostgreSQL 16 and Redis 7 shared two vCPUs on a three-vCPU Xeon E5-2680 v2 VPS with 3.8 GiB of RAM. The demo stayed online. Its traffic and the hypervisor can affect these results.

- Seed 10,000 users, 20,000 torrents and 100,000 history records. The initial 200,000 announces all succeeded at 1,492/s on reused connections. This is a preload rate.
- Run `k6/announce.js` on the third vCPU with a new HTTPS connection per announce, 30 initial and 95 maximum generator VUs. Keep the 200,000 peers in memory. At 100 announces/s only 60,000 peers would renew every ten minutes in steady state.
- Run `k6/load.js` on a separate machine through a private SSH tunnel to Caddy. Each virtual browser signs in with its own account and simulated client IP. Navigation takes place every 20–40 seconds. An open tab checks notices every 30 seconds. Only the shoutbox page polls messages every four seconds.
- `web_req_ms` measures individual HTTP requests, including polling. `web_page_ms` measures the elapsed time for one navigation, including the HTML request on a full reload and the subsequent API batch. Each forum page counts separately. These timings exclude static assets and browser rendering. `web_tabs_opened` counts successful initial sign-ins, including warm-up.

### Ramp

Use `WEB_STAGES=75:35s,75:35s,150:35s,150:35s,225:35s,225:35s STEP_S=35 STEPS=6 DURATION=210s LOGIN_PER_MIN=30 TORZNAB_PER_MIN=40`. The 100/s announce stream started during the first ramp and ran across all three holds. Three scheduled iterations were missed. All 19,298 measured announces succeeded with a 44.7 ms p95 including TLS. All 4,673 HTTP requests from the web generator succeeded. Redis reported 179,961 seeders and 20,039 leechers.

| Target tabs during hold | Web requests p95 | Navigation p95 | Home HTML p95 | Mean stack vCPUs | Peak sampled stack MiB |
| ---: | ---: | ---: | ---: | ---: | ---: |
| 75 | 427 ms | 728 ms | 1,043 ms | 0.95 | 479 |
| 150 | 325 ms | 512 ms | 909 ms | 1.04 | 507 |
| 225 | 296 ms | 474 ms | 673 ms | 1.15 | 513 |

The 35-second holds include the tail of each login burst. As the number of tabs grows, inexpensive background requests account for a larger share of samples. Compare the same type of request across holds. Across the whole run, including the ramps, the navigation p95 was 782 ms. CPU and memory are approximate four-second samples of the six test services, excluding the generator, OS and inactive file cache.

### Repeat with 225 tabs and fresh TLS connections

Use `WEB_STAGES=225:65s,225:145s DURATION=210s LOGIN_PER_MIN=30 TORZNAB_PER_MIN=40`. Sign-ins finished about 70 seconds into the run. The server took several more seconds to finish the initial home pages. Over seconds 70–210, including that backlog and the change in announce rate, web p95 was 481 ms per request and 708 ms per navigation. All 6,249 HTTP requests succeeded.

The table compares two equally long steady windows from the k6 CSV output, seconds [80, 130) and [150, 200). Web percentiles use nearest rank. Announce percentiles include connect and TLS times from the separate k6 runs. The announcement generator used `PREALLOCATED_VUS=72 MAX_VUS=160` on both runs. The generator reported nine missed iterations at 200/s, so treat that rate as approximate.

| Target announces/s | Announce p95 | Web requests p95 | Navigation p95 | Full home reload p95 | Stack vCPUs | Peak sampled MiB |
| ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 100 | 54 ms | 374 ms (1,483) | 526 ms (428) | 979 ms (38) | 1.21 | 565 |
| 200 | 132 ms | 391 ms (1,463) | 581 ms (407) | 1,109 ms (35) | 1.46 | 559 |

The counts in parentheses are samples. Caddy averaged 0.44 and 0.62 vCPU, the Rust tracker 0.07 and 0.11, PostgreSQL 0.21 and 0.24, and Nuxt about 0.4 at both rates. During the login ramp Nuxt alone approached one vCPU. At 333/s in a separate short calibration, k6 missed 178 iterations with a 95-VU cap. That run does not establish a tracker ceiling.

### Operating point checked separately

Use `WEB_STAGES=150:60s,150:90s DURATION=150s WARMUP=75 STEP_S=75 STEPS=2 LOGIN_PER_MIN=30 TORZNAB_PER_MIN=40`. Run the announcement generator alongside it with `MODE=steady USERS=10000 TORRENTS=20000 RATE=100 DURATION=162s WARMUP=79 PREALLOCATED_VUS=72 MAX_VUS=160`. All 150 accounts signed in by second 62. The following figures cover the final 75 seconds of web traffic, excluding k6's shutdown grace period.

| Operation | Samples | p95 |
| --- | ---: | ---: |
| Individual web request | 1,537 | 229 ms |
| Navigation | 417 | 408 ms |
| Full home reload, included in navigation | 36 | 707 ms |
| Additional login | 37 | 443 ms |
| Torznab | 50 | 263 ms |
| Announce including TLS, separate 83-second measurement | 8,301 | 31 ms |

Both generators reported zero missed iterations. All 3,094 HTTP requests from the web generator, including warm-up, and all measured announces succeeded. The stack averaged about 0.97 vCPU and peaked at 557 MiB sampled memory during the hold. None of the six containers restarted or ran out of memory.

For this workload, plan around **150 simultaneously browsing members plus 100 announces/s** on the tested two vCPUs. At a 600-second interval and 20 peers per member this traffic corresponds to 3,000 active torrent clients with 20 peers each. The 10,000 seeded accounts and 200,000 resident peers describe the dataset. The run did not renew all those peers in ten minutes. The 225-tab results put navigation above the 500 ms target on repeat. A sustained multi-hour test, including real asset downloads, uploads and maintenance jobs, would be needed to set a long-term capacity limit.

## Second VPS pass, 20 December 2026

Compared the preceding optimizations with the batched homepage, menu summary, prepared member and dashboard queries, and selective announcement logs. Both production builds ran on the same isolated two-vCPU stack described above, with the same database and 200,000 resident peers. The new tracker restored all peers from the first binary's snapshot.

### 225 signed-in tabs and 100 announces/s

Run the following generators together against an isolated test installation. The announcement generator runs on a separate vCPU with fresh TLS connections. The web generator runs off-host through a private SSH tunnel. The scripts need the test hosts, synthetic verifier and Caddy address as described above.

```bash
# k6/announce.js
MODE=steady USERS=10000 TORRENTS=20000 RATE=100 DURATION=172s WARMUP=4 PREALLOCATED_VUS=72 MAX_VUS=160
# k6/load.js
USERS=10000 WEB_STAGES=225:75s,225:85s DURATION=160s STEP_S=80 STEPS=2 LOGIN_PER_MIN=30 TORZNAB_PER_MIN=40
```

All durations below are k6 p95 values. The first 80 seconds include sign-ins, initial page loads and ongoing navigation. The second 80 seconds include the last few responses from that burst. Clients choose journeys at random and the shared VPS varies in speed. The baseline received the same load model, with the original dashboard and bonus URLs. The new version requests `/api/dashboard?home=1` and `/api/bonus/me?summary=1`. Both versions include the conservative description-policy request on a full page load.

| Measurement | Previous build | New build |
| --- | ---: | ---: |
| Web request during sign-ins | 1,307 ms | 472 ms |
| Login during sign-ins | 2,564 ms | 1,079 ms |
| Navigation during sign-ins | 3,185 ms | 925 ms |
| Web request, second half | 524 ms | 265 ms |
| Navigation, second half | 852 ms | 372 ms |
| Home HTML, second half | 3,425 ms | 600 ms |
| Announce including TLS | 43 ms | 36 ms |
| Stack CPU, whole run | 1.38 vCPU | 1.28 vCPU |
| Peak sampled stack memory | 658 MiB | 614 MiB |

Both runs opened 225 tabs. There were no errors or missed iterations in either generator. The second run completed 4,634 HTTP requests from the web generator and 16,802 measured announces. With 100 accepted announces followed by one refused announce, the new Caddy configuration wrote only the refusal to the tracker access log. Caddy CPU remained close to 0.4 vCPU at 100/s. The clear benefit of this change is reduced disk traffic. The first half still exceeds the 500 ms navigation budget.

### Stress test with 500 signed-in tabs

The web generator used `WEB_STAGES=500:180s,500:140s` and the same login and Torznab rates. All 500 tabs opened within 200 seconds. During the ramp we raised the disposable Caddy container's memory cap from 175 to 320 MiB. Two of 663 login attempts returned 502 during the ramp, with upstream connection resets in Caddy. These were the only HTTP errors in 16,190 web generator requests.

| Seconds from web start | Target announces/s | Web request p95 | Navigation p95 | Mean stack vCPUs | Peak sampled MiB |
| --- | ---: | ---: | ---: | ---: | ---: |
| 210–240 | 100 | 1,029 ms | 1,417 ms | 1.52 | 660 |
| 260–320 | 333 | 9,530 ms | 14,689 ms | 1.76 | 754 |

These are short windows of completed requests. The first generator missed 26 scheduled iterations across its full run. For the second window the announce generator moved off-host onto a separate SSH tunnel. It hit the 250-VU limit and missed 6,751 of about 25,308 scheduled iterations in 76 seconds, averaging about **244 starts/s**. All 17,602 announces measured after five seconds of warm-up succeeded, with a TLS-inclusive p95 of 1,635 ms. The tunnel and generator can also limit throughput. Neither the 333/s target nor the 500 ms navigation budget at 500 tabs was achieved.

After this run we shortened the idle upstream connection lifetime in Caddy to 3 seconds for Nuxt and 8 seconds for the tracker. Six waves of 20 simultaneous logins separated by five-second pauses all succeeded. This check does not rule out resets under sustained overload. Separate HTTPS checks verified per-member balances and HnR counts, immediate logout of another session, exclusion of unapproved artwork and a valid tracker response.

### Repeat at 225 tabs with the final Caddy settings

The same web stages and 100 fresh TLS announces/s ran again after the stress test, with the higher Caddy memory cap still in place. All 4,544 web generator requests succeeded. Neither generator missed an iteration. The navigation p95 was 964 ms during the opening burst, **445 ms** in the second half and 732 ms across the entire run. The second-half request p95 was 320 ms. The stack averaged 1.24 vCPU and peaked at 778 MiB sampled memory. Capacity planning should account for this higher memory use after a burst.

The 175-second announce run measured 17,101 responses after warm-up, with a 34 ms p95 including TLS. We had left one synthetic torrent unapproved after the visibility check. All 44 refusals matched its 44 scheduled announces within 100 ms. A direct check returned `Torrent not found or inactive`. The other 17,057 announces succeeded.

With one navigation every 20–40 seconds per tab, **225 browsing members plus 100 announces/s** met the navigation budget in the second half on both optimized runs. Allow more headroom for synchronized sign-ins and full page reloads. These short tests exclude browser rendering and asset downloads.

## Comparing tracker versions, 21 December 2026

The [server sizing history](https://florianjs.github.io/trackarr/guide/server-sizing.html#historical-sizing-estimates) keeps dated measurements alongside the original hardware and price assumptions. For each new comparison, append the commit, test date, hardware, workload, metric and result. Keep the older rows. Record the provider, currency, tax treatment and quote date separately from measured capacity. A change in the hosting offer alone says nothing about a performance improvement.

For the four-version comparison, build each checkout with its own locked dependencies and run `large_swarm_capacity` alone in release mode on macOS arm64 under `/usr/bin/time -l`. Use a fresh process for each of three runs. Compare peak memory footprint, population time and elapsed time for one statistics pass. Use the same counters and units for every version.

The v1.5 audit commit `547c8ae` and v2.0.0 release `fa896f0` predate this test. In temporary exports, register a test-only module containing just `large_swarm_capacity` from `56aa41e` with its imports. Change the update's `clock: || now` to `now`. Construct one `crate::dedupe::Dedupe::default()` outside the loop, call its `purge(now)` in place of `swarms.purge_duplicates(now)` and assert that `dedupe.claim(&info_hash, &peer_id, Event::Started, now)` succeeds after each insert. The newer tracker performs this check inside the swarm. Keep all totals and role assertions. No production code was backported.

### v1.5.0 vs v2.1.0, 21 December 2026

This comparison uses the v1.5.0 tag (`2365641`) and the v2.1.0 tracker source (`19d7e35`). The earlier audit used a later v1.5 commit. Each process populated 12,020,656 peers (60,747 leechers) over 347,871 torrents and 453,111 owners, then computed statistics and checked ten deadlines before any peer could expire.

| Run | Build | Peak footprint | Peak RSS | Population | Statistics | Ten expiry checks |
| ---: | --- | ---: | ---: | ---: | ---: | ---: |
| 1 | v1.5.0 | 3.550 GB | 3.287 GB | 14.159 s | 2.240 s | 1.097 s |
| 2 | v2.1.0 | 3.085 GB | 3.749 GB | 10.381 s | 1.067 s | 5.541 µs |
| 3 | v2.1.0 | 2.781 GB | 3.631 GB | 10.406 s | 1.042 s | 4.167 µs |
| 4 | v1.5.0 | 3.551 GB | 3.915 GB | 13.788 s | 2.539 s | 1.021 s |
| 5 | v1.5.0 | 3.550 GB | 3.523 GB | 13.787 s | 2.155 s | 0.889 s |
| 6 | v2.1.0 | 2.872 GB | 3.550 GB | 10.463 s | 1.139 s | 4.083 µs |

Medians use unrounded timings. Statistics took **52% less time** and population took **25% less time**. The macOS peak footprint fell by 19% while peak RSS rose. Both measures are in decimal GB. These results do not predict Linux container memory, peak website traffic or live announce throughput. The expiry checks measure the fast path when there is nothing to remove.

To repeat, use macOS arm64, Rust 1.95.0 and each version’s locked dependencies. For v1.5.0, copy only the v2.1.0 `large_swarm_capacity` test with the clock and deduplication adaptations above. For each pre-expiry check, check that the returned vector is empty with `.is_empty()`. Leave production code unchanged. In each tracker directory, build with `cargo test --locked --release --no-run`, then run `/usr/bin/time -l <test-binary> --ignored --nocapture --exact capacity::large_swarm_capacity` in the order shown.

### Expiry sweeps before the first deadline

Run `cargo test --release --locked large_swarm_capacity -- --ignored --nocapture` in `tracker/`. To reproduce the reference, use `02bd0d9` with only the same test change in `src/capacity.rs`. Both versions populate 12,020,656 peers over ten simulated minutes. After computing statistics, the test runs the expiry check once per simulated minute from minute 10 through 19. No peer can expire yet.

On macOS arm64, ten checks took a median **918 ms** on the reference and **34 µs** with a lower bound on the next expiry per shard. The order was A, B, B, A, A, B in fresh release processes. Median peak footprint was 3.12 GB for both. This measures the best case for skipping work. When peers stop, switch roles or reach their deadlines, the affected shards still need scanning. The site statistics pass still visits every peer.

To check the Redis publication path independently, point `REDIS_URL` at a disposable Redis instance with no Sentinel settings. From `tracker/`, run both checks below. The first verifies every field after replacing a hash with 2,001, 1,000, one and zero entries. The second waits one second on an empty test list to check that the configured command timeout applies beyond the client's 500 ms default.

```bash
TRACKARR_SCALE_TEST=1 cargo test --locked replace_hash_streams -- --ignored
TRACKARR_SCALE_TEST=1 cargo test --locked command_timeout_applies -- --ignored
```

## One million resident peers on a shared VPS, 21 December 2026

This announce-only run used the compact Rust build from [#222](https://github.com/florianjs/trackarr/pull/222), PostgreSQL 16, Redis 7 and one active HTTPS proxy at a time. No web workload or PgBouncer ran in this test. Docker used an internal network on a 5-vCPU Xeon E5-2680 v2 host with 5,931 MiB of RAM. The proxy had CPUs 0–1, k6 had CPUs 2–3 capped at 1.75 cores, and Rust and PostgreSQL shared CPUs 3–4 with a one-core limit each. The generator and database could contend for CPU 3.

We used the Trackarr schema and the synthetic IDs from `scale.sql`. Increase the account and history counts to 500,000, approve all 347,871 torrents and add an unfinished history record for slot zero of each of the first 50,000 accounts. The resulting 550,000 history rows are much smaller than a long-running tracker's history. Restore a version-1 snapshot with 20 peers per active account, constructed from `peerOf` in `k6/announce.js`. Set the previous counters and timestamps ten minutes back. The restored tracker reported 899,859 seeders and 100,141 leechers across 277,887 populated swarms.

Use the certificate generation and proxy settings from the [fixed-response HTTPS comparison](https://github.com/florianjs/trackarr/tree/e5b6f61/tests/load/edge). Replace its Nginx origin with the Rust tracker at `trackarr-tracker:8080`. Only inside the private network, forward the synthetic test IPs. Use `USERS=50000 TORRENTS=347871 PPU=20 SPREAD=1 PREALLOCATED_VUS=100 MAX_VUS=200` with fresh HTTPS connections and default intervals. Every run restarts the sequence at zero, reusing some accounts and lookups.

Warm up each proxy for eight seconds at 100/s. The first 20-second Caddy run at 333/s overlapped a full stats publication. All 6,478 requests succeeded but k6 missed 182 starts. Keep this cold result separate. The following six 20-second runs used the order Nginx, HAProxy, Caddy, Caddy, HAProxy, Nginx.

| Proxy | CPU (vCPUs), each run | p95 including TLS | Missed starts |
| --- | ---: | ---: | ---: |
| Nginx | 0.64 / 0.58 | 18.4 / 6.5 ms | 0 / 0 |
| HAProxy | 0.74 / 0.68 | 16.9 / 20.1 ms | 0 / 0 |
| Caddy | 0.91 / 0.87 | 37.0 / 9.3 ms | 58 / 0 |

All 39,907 delivered requests succeeded. Pending accounting returned to zero after the series. Rust used roughly 237–239 MiB of anonymous memory at the six endpoints. PostgreSQL CPU ranged from about 0.04 to 0.61 vCPU, depending on cache state and the timing of writes. Background maintenance, shared CPU and missed starts limit comparisons between individual runs.

A separate 75-second HAProxy run at 500/s delivered 37,137 valid responses, p95 106.5 ms, and missed 364 starts. Dividing service CPU deltas by 75 s gives 1.08 vCPUs for HAProxy, 0.79 for PostgreSQL, 0.27 for Rust and 0.007 for Redis. At the end 1,804 entries awaited accounting and the count returned to zero before the next test. This workload exceeded the rate the setup could reliably deliver.

In a 90-second Nginx run at 333/s, all 28,553 sent requests succeeded, p95 was 387.5 ms and k6 missed 1,418 starts. The 200-VU limit was reached. The accounting queue drained to zero eight seconds later. The 20-second results would overstate what this configuration could sustain.

For a repeat, the tracker shared CPUs 0–1 with Nginx, PostgreSQL and Redis used CPU 4 and k6 used CPUs 2–3. All 28,765 requests succeeded, p95 was 446.7 ms and k6 missed 1,208 starts. CPU steal averaged 2.7% across the host with a maximum one-second sample of 37.8%. Across the whole experiment the tracker counted 143,243 announces, PostgreSQL recorded 143,243 account updates and 129,154 history updates, and pending accounting returned to zero. A separate generator host and a full renewal cycle would be needed to estimate sustained capacity.

### Maintenance and generator limits, 21 December 2026

We repeated the 90-second Nginx scenario at 333/s on the same type of host with 500,000 registered accounts, 550,000 history entries and one million resident peers. Use the CPU allocation of the repeat above. Each run starts a fresh tracker, proxy and k6 container. Restore the same peer snapshot, keep PostgreSQL and Redis running, and set `TRACKER_WARMUP=1` to exercise a full publication during the test. The age of the snapshot and the database cache change between runs.

Collect the upstream response time from Nginx at completion and probe the tracker's private `/health` endpoint over a persistent connection, waiting 40 ms between responses. This route does no SQL work. The table shows the largest probe latency and the number of upstream responses over 500 ms in seconds 55–62 after launching k6. This window covers the first periodic sweep and statistics publication. End-to-end p95 and missed starts cover all 90 seconds.

| Rust build, in run order | Local port range in k6 | Peak probe | Slow upstream responses | HTTPS p95 | Starts missed |
| --- | --- | ---: | ---: | ---: | ---: |
| Reference `02bd0d9` | 32768–60999 | 925 ms | 199 | 426.7 ms | 1,283 |
| Maintenance `8229d9e` | 32768–60999 | 23 ms | 0 | 527.2 ms | 1,896 |
| Maintenance `8229d9e` | 32768–60999 | 16 ms | 0 | 458.1 ms | 1,783 |
| Reference `02bd0d9` | 32768–60999 | 980 ms | 200 | 392.0 ms | 1,816 |
| Maintenance `8229d9e` | 1024–65535 | 133 ms | 0 | 51.6 ms | 100 |
| Maintenance and Redis timeout fix `e324bc2` | 1024–65535 | 98 ms | 0 | 36.9 ms | 44 |
| Same build, larger PostgreSQL memory limit | 1024–65535 | 124 ms | 0 | 33.9 ms | 12 |

The maintenance change removed the long pause in these samples. End-to-end p95 did not improve with the original generator settings. Around second 43, roughly 14,120 even local ports were in TIME_WAIT and k6 reached its CPU cap. With `K6_WIDE_PORTS=1`, connection p95 fell from 214–233 ms to 2.4 ms on the same Rust build. This changes the test client only. VPS contention and cache state also varied.

Redis started empty on the first run. Subsequent replacements of a populated hash triggered a timeout on both builds. Redis completed the two maintenance runs' large `RENAME` commands in 581 and 589 ms. Both exceeded the client's internal 500 ms limit. The tracker reported `trackarr_tracker_published 0` even though the hash contained all 277,887 fields. Check this gauge and both Redis hash sizes in addition to validating the response bodies and pending accounting.

The final build applies `REDIS_COMMAND_TIMEOUT_MS` to the underlying connection as well. After restoring a fresh snapshot of the same peers, Redis took 549 ms to replace the swarm hash and the tracker confirmed publication. We checked 50,000 user fields, 277,887 swarm fields, 29,926 successful responses, 29,926 account updates and zero pending accounting entries eight seconds after the run.

For the last run, raise only the PostgreSQL container memory limit from 950 to 1,650 MiB. Keep `shared_buffers=192MB`, one vCPU and the same 333/s target. Enable `track_io_timing` and reset `pg_stat_statements` before each run on this disposable instance. Cumulative block read time across the five main queries fell from 25.4 to 13.3 seconds. The client received 29,959 valid responses and p99 fell from 173 to 99 ms. The second run also had a warmer cache and lower CPU steal. One pair of runs cannot isolate the effect of memory.

Across all seven runs, the tracker accepted 202,862 announces. PostgreSQL recorded 202,862 account updates and 182,872 history updates. The accounting queue drained every time. Every run missed some starts, so none establishes a sustained capacity of 333/s.

### PostgreSQL credits with 50,000 active accounts

After the 90-second run, copy the first 50,000 synthetic accounts in ID order into two tables with the same indexes, following `scale-writes.sql`. Use fillfactor 100 and 75. In one transaction run ten disjoint batches of 2,500 accounts each in numeric member order, alternating which table runs first. Add 0.20 bonus points per account using the same array update as the tracker. Verify affected row counts, read `pg_stat_xact_user_tables` and roll back both copies.

| Fillfactor | Initial heap | Median statement | Slowest statement | Same-page updates |
| --- | ---: | ---: | ---: | ---: |
| 100 | 10 MiB | 174 ms | 255 ms | 0 / 25,000 |
| 75 | 14 MiB | 77 ms | 406 ms | 17,732 / 25,000 |

These are freshly packed copies. The running fixture already saw 49,097 same-page updates out of 114,478 account updates. The transaction excludes commit costs and sustained vacuum activity. It cannot establish the impact of a fillfactor change on an existing installation.

## Large catalogue completion reads, 21 December 2026

Compare the optimized web cache (`3ba5734`, A) with the same code plus deferred swarm counts and read-only batches (B). Use Node 26.15.1 on macOS and a dedicated Redis 7 container with one CPU and 512 MiB. Generate 347,871 ascending hashes as 40-digit hexadecimal strings with leading zeroes. For each zero-based index i, store i completions, i modulo 100 seeders and one leecher using the normal prefixed keys.

Run `rankCatalog` with the Redis loaders, sorting by completions descending, page 1, limit 25. Check the total and all 25 hashes and counters. Start a fresh Node process for each scan in order A, B, B, A, B, A. Measure wall time and Node CPU around the ranking call, peak RSS for the process, and deltas of Redis `used_cpu_user` plus `used_cpu_sys` and `total_net_input_bytes` from `INFO`.

| Median of three cold scans | Wall time | Node CPU | Peak Node RSS | Redis CPU | Redis input |
| --- | ---: | ---: | ---: | ---: | ---: |
| A | 2.39 s | 2.01 s | 560 MiB | 1.01 s | 48.39 MB |
| B | 1.77 s | 0.80 s | 303 MiB | 0.91 s | 22.03 MB |

This isolates the ranking step. SQL, HTTP, rendering and concurrent tracker writes are excluded. Redis CPU samples overlapped across variants. The clearest improvements were Node CPU, peak RSS and Redis input bytes. A separate Redis 7 check with `EVAL_RO` disabled verified missing counters, duplicate positions, key prefixes and propagation of type errors.

## Component benchmarks at 453,111 accounts, 20 December 2026

Use a **disposable** PostgreSQL database with the Trackarr schema, including the unique HnR index. The fixture contains 453,111 accounts, 347,871 torrents and 453,111 history rows. It deliberately omits payloads and most download history. A real catalogue with 38 million completions may have very different I/O costs. The tests below run locally from the repository root.

```bash
export DATABASE_URL=postgres://tracker:example@127.0.0.1:57591/perf DB_SSL=false
export TRACKARR_SCALE_TEST=1
psql "$DATABASE_URL" -f tests/load/scale.sql
npx tsx tests/load/catalog.ts
psql "$DATABASE_URL" -f tests/load/scale-writes.sql
export TRACKARR_SCALE_FILE="$(mktemp -d)/peers.bin"
python3 tests/load/scale-snapshot.py "$TRACKARR_SCALE_FILE"
cd tracker
cargo test --release --locked capacity:: -- --ignored --nocapture --test-threads=1
```

For peak memory, run each ignored test separately using the release test executable printed by `cargo test --release --locked --no-run` and the platform's time utility. On macOS we used `/usr/bin/time -l`. Generate the snapshot immediately before the test because its timestamps expire. The twelve-million-peer test needs several GiB of free RAM.

### Read pressure

PostgreSQL 16 ran in Docker with a three-CPU limit, 1,900 MiB memory, 384 MiB shared buffers and random_page_cost 1.1. The release Rust test ran on the same Mac, using four Tokio threads. There was no PgBouncer or TLS in this test. Each run started with empty tracker caches. PostgreSQL buffers were warm for the comparison. The test checks 30,000 user, torrent and history triples at concurrency 128, including 13,642 distinct torrents and 15,000 absent history pairs. Each result is checked against its expected identity and history. Record statement calls with pg_stat_statements, installed after schema push.

| Alternating runs | Lookups per second (triples) | p95 per triple | SQL calls for these reads | Rust test CPU seconds (user + system) |
| --- | ---: | ---: | ---: | ---: |
| Individual reads A | 12,706 | 13.75 ms | 73,642 | 3.14 |
| Grouped A | 69,292 | 2.70 ms | 2,676 | 0.40 |
| Grouped B | 64,562 | 2.89 ms | 2,730 | 0.39 |
| Individual reads B | 13,027 | 13.17 ms | 73,642 | 2.97 |

A separate first grouped run after other database workloads reached 24,581 triples/s with 16.94 ms p95. The improvement depends on cache residency, concurrent requests and database latency. The read test does not measure full announces.

The renewal test uses 30,000 distinct members, one peer each, with 29,850 seeders and 150 leechers. It checks access, swarm updates, the encoded intervals and pending credits. The final run took 518 ms. This excludes HTTP parsing, TLS, background jobs and the accounting flush.

### Memory and restart

- The final swarm test inserted 12,020,656 synthetic peers, with 60,747 leechers, over 347,871 uniformly populated swarms and 453,111 simulated endpoints. Peak resident memory was 5.14 GB (decimal). The statistics pass took 1.14 seconds. This excludes the database, HTTP stack, owner strings, bonus sets and lookup caches.
- Restoring 1,200,000 peers from a separate binary fixture peaked at 851–853 MB before streaming and 631–639 MB after. The final restore took 917 ms. Compare with the same version-1 file layout and a similar distribution of owners.

### Compact peer counters, 21 December 2026

Compare `56aa41e` (A) with compact remaining-byte counters and owner clocks (B). Run the release test executable under `/usr/bin/time -l` on macOS arm64 with `--ignored large_swarm_capacity --nocapture`. Alternate A, B, B, A, A, B with a fresh process for each run. Each inserts the same 12,020,656 peers and checks swarm, endpoint, user and role totals. Units below are decimal GB.

| Median of three runs | Peak memory footprint | Maximum RSS | Population | Statistics pass |
| --- | ---: | ---: | ---: | ---: |
| A | 3.68 GB | 3.74 GB | 10.55 s | 1.07 s |
| B | 2.94 GB | 3.80 GB | 10.26 s | 1.05 s |

Footprint ranged from 3.67 to 3.68 GB for A and from 2.88 to 3.12 GB for B. RSS ranges overlapped. Only the footprint metric showed a clear reduction. The isolated test excludes live connections, lookup caches and the database. A separate `snapshot_capacity` run on the same 1,200,000-peer version-1 fixture restored every peer in both binaries, with peak footprints of 334 MB and 310 MB respectively.

### PostgreSQL writes and catalogue

The write probe copies the accounts to two indexed tables, updates the same scattered accounts in each and rolls back. Each table receives the smaller batch first. The batches deliberately assume a different member per update. A live tracker merges credit by member. These times exclude commit, HnR updates, network transfer and sustained vacuum work.

| Accounts updated | Default fillfactor 100 | Fillfactor 75 |
| ---: | ---: | ---: |
| 33,728 | 1.49 s | 0.72 s |
| 100,174 | 2.79 s | 0.94 s |
| Table size before updates, excluding indexes | 93 MiB | 126 MiB |

A separate replay of the two ledger statements against the original fixture, with consecutive accounts, took 1.52 + 0.35 seconds at 33,728 rows and 3.00 + 0.54 seconds at 100,174 rows. This used rolled-back statements with text array parameters. The two trials have different layouts and cannot be combined into an end-to-end throughput estimate.

The catalogue probe compares the original relational query against the new query for the same 25 results. It alternates order and checks the contents, pagination, ties, hidden releases and omission of private torrent blobs. In one repeat with the newest torrent awaiting approval, median time for the first page went from 4.78 to 2.64 ms. At offsets 2,500 and 25,000 it went from 12.97 to 3.00 ms and from 96.98 to 6.90 ms. Offset 25 stayed near 2.1 ms. The measurements exclude network access to the site, page counts, version matching and Redis enrichment.

## Authenticated homepage rendering, 21 December 2026

Compare `50fad76` (A) with request-scoped Nuxt reads (B). Use a production build on macOS with Node 26.15.1, PostgreSQL 16 (2 CPUs, 1 GiB) and Redis 7 (1 CPU, 512 MiB). Use `seed.sql` with `lo=1` and `hi=1000` for 1,000 members, 2,000 torrents and 10,000 history entries. Leave posters and the tracker off.

1. Start a fresh Nuxt process for each run in order A, B, B, A, A, B. Sign in as `load_u101` through `load_u108` and set the English locale.
2. Warm up with 32 requests. Then issue 400 full `GET /` requests over loopback HTTP in a closed loop, one outstanding request per session. Read the entire HTML response. Reject redirects, wrong usernames or balances, exposed passkeys and repeated CSP nonces.
3. Measure Node user plus system CPU with `process.cpuUsage()` around the timed requests and divide by 400. Record elapsed time, p95 per request and process peak RSS. Report the median of three runs per build.

| Build | CPU ms/page | Pages/s | p95 | Peak RSS |
| --- | ---: | ---: | ---: | ---: |
| A | 11.04 | 121 | 82 ms | 436 MiB |
| B | 9.24 | 156 | 62 ms | 430 MiB |

The 2,400 timed renders exclude login, TLS, static assets and browser execution. Separate Chromium checks covered hydration, catalogue navigation, returning home and session revocation in English, French and Arabic.

## Mixed HTTPS tests on a five-vCPU VPS, 21 December 2026

The VPS had 5 shared Xeon E5-2680 v2 vCPUs and 5,931 MiB of RAM. The stack used CPUs 0–3. k6 1.4.2 used CPU 4 for announces and an external Mac ran k6 2.4.0 over an SSH tunnel to the private Caddy listener for web traffic. The tunnel adds latency and can introduce queueing. All services ran in a separate Docker project without published ports. The tests used local certificates, synthetic IPs, 10,000 users, 20,000 torrents, 100,000 completed history entries and 200,000 announced peers. The distribution was skewed towards popular torrents, with 179,961 seeders and 20,039 leechers. The warm-up for publishing tracker metrics was 15 seconds. The production interval remained 600 seconds.

### Cost of opening connections

Each row lasted 35 seconds at 333 announces/s after population. Both delivered 11,656 successful responses and missed no scheduled starts. CPU figures are mean vCPUs from eight four-second cgroup samples. Reuse changes connection setup, proxy work and multiplexing. This comparison does not isolate a particular TLS operation.

| Connection per announce | p95 including connect | Caddy | Rust | PostgreSQL | PgBouncer |
| --- | ---: | ---: | ---: | ---: | ---: |
| Fresh HTTPS | 33.2 ms | 0.95 | 0.14 | 0.27 | 0.08 |
| Reused HTTPS, diagnostic only | 6.0 ms | 0.39 | 0.16 | 0.30 | 0.09 |

### Compact peer lists

Two local runs per binary of `large_swarm_capacity` on macOS, with the same 12,020,656 peers as above. The peak memory footprint reported by `/usr/bin/time -l` was 4.06–4.07 GB before and 3.66 GB after. Maximum RSS fluctuated more, 4.52–5.56 GB before and 3.85–4.49 GB after. Use the same counter when comparing. Population took 10.61–11.29 seconds before and 9.92–10.23 seconds after. Two alternating runs of the streaming restore test reduced peak footprint from 433 MB to 334 MB and maximum RSS from 632–635 MB to 592–597 MB. These figures exclude the rest of the site.

### Web and tracker together

The web generator used `WEB_STAGES=500:120s,500:90s DURATION=210s LOGIN_PER_MIN=30 TORZNAB_PER_MIN=40 STEP_S=30 STEPS=7 WARMUP=0`. One click every 20–40 seconds. An independent generator requested 333 new HTTPS connections per second for 222 seconds with 72 preallocated VUs and a maximum of 190. Both runs started after the tracker had accepted 200,000 peers. Each row represents one run on a shared VPS, including cold web requests.

| Configuration | Navigation p95 across run | First 120 s | Next 90 s | Last 60 s of hold | Web HTTP errors | Actual announces/s | Missed starts |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Previous storage, one Nuxt process | 1,619 ms | 2,968 ms | 902 ms | 357 ms | 0 / 11,681 | 331.4 | 348 |
| Compact storage, prepared web queries, two Nuxt processes | 527 ms | 654 ms | 413 ms | 408 ms | 0 / 11,743 | 331.1 | 424 |

Both reached 500 authenticated tabs. Every sent announce was accepted. Missed starts prevent claiming sustained 333/s in this mixed workload. The change helped the sign-in surge, with little benefit once settled. Several variables changed together, including cache residency and CPU contention. The results cannot attribute a speedup to any individual change. During the final minute the two stacks averaged 2.32 and 2.41 vCPUs. Their sampled peaks over the run were 698 and 862 MiB respectively, excluding the generators. The tracker component peaked at 80 and 60 MiB respectively during the ramp.

Use `--out csv=web.csv` with k6 and `python3 tests/load/phases.py web.csv 0:4 4:7 5:7` to pool individual tagged samples across ranges of 30-second steps. The ranges include their first step and exclude their last. The overall k6 result also counts requests finishing after the last step. Browser rendering and static assets are excluded.

### Higher web concurrency with active accounting

The next runs used both web processes, the compact tracker, 179,181 additional unfinished HnR entries, `SPREAD=1`, 30 extra sign-ins and 40 Torznab requests per minute. At 134 fresh HTTPS announces/s, the imposed rate approximates 179,961 seeders at 1,800 seconds plus 20,039 leechers at 600 seconds. The generator controls timing. It did not wait for each client's advertised interval, and the synthetic peer mix was still 90% seeders. The test stresses many distinct accounts per flush. It does not cover a full renewal cycle.

The first active-history run used `WEB_STAGES=750:150s,750:60s,1000:60s,1000:90s`, `DURATION=360s`, 30-second steps and no excluded warm-up. At the 750-tab hold, p95 was 338 ms for 1,679 navigations and 208 ms for 5,964 individual requests. The stack averaged about 2.63 vCPUs and peaked at 958 MiB in that window. The single SSH forwarding process later hit its soft limit of 1,024 open files. Only 974 tabs opened, with 221 failed sign-in attempts. Discard that last stage for capacity planning. Over the whole run k6 delivered 50,612 successful announces and missed 41 starts. PostgreSQL recorded 45,512 updates to HnR history and 51,767 to users. Pending tracker accounting drained to zero.

For the repeat, two SSH processes forwarded different local ports to the same Caddy instance. The generator used `WEB_URL=https://trackarr.localhost:58444,https://trackarr.localhost:58445`, `WEB_STAGES=1000:210s,1000:90s DURATION=300s STEP_S=30 STEPS=10 WARMUP=0`. We preallocated 170 announce VUs (maximum 190) and gave Caddy a 600 MiB memory limit. All 1,000 tabs signed in, the last around second 220. The 29,030 web HTTP requests and 41,809 announces all succeeded. Neither generator dropped iterations. The tracker delivered 134/s with 51 ms p95 including TLS. No stack container restarted or was OOM-killed. A separate check on eight accounts verified the session identity and balance over both tunnels.

| Window | Navigations | Navigation p95 | Web request p95 | Login p95 |
| --- | ---: | ---: | ---: | ---: |
| 0–210 s, opening tabs | 4,109 | 2,292 ms | 1,885 ms | 5,123 ms |
| 210–300 s, including the backlog | 3,366 | 2,617 ms | 1,674 ms | 11,617 ms |
| 240–300 s, settled | 2,217 | 308 ms | 201 ms | 566 ms |

Across the entire run, navigation p95 was **2,356 ms**. During one four-second sample towards the end of the ramp, host CPU steal reached 16.3%. The two Nuxt processes together later reached about 1.98 vCPUs. The final minute averaged about 2.65 vCPUs for the services (Nuxt 1.14, PostgreSQL 0.61, Caddy 0.61, PgBouncer 0.15, Rust 0.11, Redis 0.05, rounded). Peak sampled working set across the run was 1,231 MiB, from cgroup memory.current less inactive_file, excluding the generators and host. The last minute demonstrates recovery. Do not treat 1,000 tabs as a sustained capacity guarantee.

### PostgreSQL history layout

Run `psql "$DATABASE_URL" -f tests/load/history-layout.sql` on the idle disposable database after the active-history scenario. On this VPS, PostgreSQL 16 built four copies of the 279,181 history rows with the same five indexes. Each copy had the same row order. The test read and updated five disjoint batches of 2,000 pairs with text input keys, rotating the order of the layouts. It checked the affected row counts and rolled back. After one warm-up batch, two runs yielded the following ranges of median execution times.

| Key type, fillfactor | Table + indexes | Indexes | Read 2,000 pairs | Credit 2,000 pairs | HOT updates per 10,000 |
| --- | ---: | ---: | ---: | ---: | ---: |
| Text, 100 | 97.60 MiB | 51.09 MiB | 245–263 ms | 484–660 ms | 0 |
| Text, 80 | 110.10 MiB | 51.09 MiB | 209–265 ms | 78–80 ms | 10,000 |
| UUID, 100 | 57.66 MiB | 28.16 MiB | 155–224 ms | 134–145 ms | 0 |
| UUID, 80 | 64.66 MiB | 28.16 MiB | 216–218 ms | 24–25 ms | 10,000 |

These figures measure relation sizes and statement time, not process RAM or CPU savings. The probe updates the credit fields using a fixed 30-second delta and returns affected rows. It excludes application traffic, foreign keys, commit and long-running vacuum. Freshly packed copies are particularly unfavourable to [same-page updates](https://www.postgresql.org/docs/16/storage-hot.html). In the actual two-tunnel run, **34,596 of 37,640** updates to the existing text history table already used HOT. Changing fillfactor on that table might have little benefit and would require more space.

[Native UUID keys](https://www.postgresql.org/docs/16/datatype-uuid.html) reduced this fixture's total history footprint by 41% at equal fillfactor 100. Converting a real database requires checking historical IDs, foreign keys across the schema, and text bindings in the tracker and web application. No migration or PostgreSQL setting change was applied.

### Web cache under catalogue churn

Local Node 26.15.1 on macOS, Redis 7 in Docker with one CPU and 512 MiB. For each run, start a fresh Node process, generate 347,871 ascending zero-padded 40-digit hexadecimal hashes, and time `rankCatalog` with the real Redis loaders. Sort by completed descending, page 1, limit 25. For zero-based index i, set the completed count to i, seeders to i modulo 100 and leechers to 1. Check all 25 hashes and counters and the total. The timing excludes fixture generation, SQL, HTTP and rendering.

| Median of three cold scans | Wall time | Node CPU time | Longest event loop delay (1 ms sampling) |
| --- | ---: | ---: | ---: |
| Main after #218 (`50fad76`) | 14.53 s | 13.92 s | 68 ms |
| Reuse the FIFO eviction iterator and skip cache writes on oversized scans | 2.67 s | 2.25 s | 17 ms |

The median peak RSS of the Node process rose from 547 to 556 MiB. The test kept the full candidate array in memory. All six runs returned the expected page, counters and total.

In a separate alternating comparison with iterator reuse enabled, dropping the candidate array and forcing garbage collection after each scan left 38.5 MiB of JS heap with cache writes and 10.3 MiB without (medians of three). Peak process RSS was similar. Oversized scans can issue more Redis reads on subsequent overlapping searches. Only matching requests that overlap in time can share an eligible ranking. A later request recomputes the total to reflect moderation changes. These measurements do not predict whole-site throughput.
