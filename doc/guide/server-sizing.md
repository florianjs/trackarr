# Server Sizing

Which server a tracker needs for a given number of members and peers, from a load audit of the production stack.

## Website CPU, 21 December 2026

Nuxt can read the dashboard, notices, categories, public statistics, branding and appearance on the current page request. Protected reads still check the member session. This saves CPU on a full page load. In-browser navigation continues to use the API.

On a local production build, eight signed-in sessions loaded the homepage concurrently. Median Node CPU time per page fell from **11.04 to 9.24 ms**. Throughput rose from 121 to 156 pages/s and p95 fell from 82 to 62 ms. Peak process RSS was similar at 436 and 430 MiB. The [test procedure](https://github.com/florianjs/trackarr/blob/main/tests/load/README.md#authenticated-homepage-rendering-21-december-2026) excludes login, TLS and tracker traffic.

For a first CPU estimate, multiply full homepage loads per second by CPU seconds per page measured on your hardware. At 50 loads/s and 9.24 ms per render, Node alone would consume about 0.46 of one core. Budget separately for API requests, sign-ins, TLS, PostgreSQL and Redis. Use a mixed test to check latency during bursts.

## Five-vCPU shared VPS, 21 December 2026

A private test used four vCPUs for the site and one for the announce generator. With 10,000 accounts, 200,000 peers and 134 fresh HTTPS announces/s, two Nuxt processes handled 1,000 authenticated browsing tabs. All 29,030 web HTTP requests and 41,809 announces succeeded. Navigation p95 was **2.36 seconds overall**, falling to **308 ms in the final minute**. A separate 750-tab hold measured 338 ms. These are short load tests. Keep headroom for sign-ins and contention with other VPS tenants.

During that final minute, the services used about 2.65 vCPUs, including 1.14 for Nuxt, 0.61 for PostgreSQL, 0.61 for Caddy and 0.11 for the Rust tracker. The sampled working set peaked at about 1.2 GiB over the run, excluding the host and load generators. The database held a synthetic catalogue and 279,181 history entries. This result cannot predict the memory needed for millions of active peers.

The [load-test notes](https://github.com/florianjs/trackarr/blob/main/tests/load/README.md) include a two-process web experiment and PostgreSQL layout benchmarks. They leave the default deployment unchanged.

## Large catalogue searches, 21 December 2026

Sorting by completed downloads can require reading a counter for every matching torrent, even for a 25-row page. For more than 100,000 candidates, Trackarr can defer seeder and leecher counts until the page is known. This applies when the sort or filters need completions and neither uses swarm counts. Smaller searches keep the normal cache. Searches combining completion and swarm criteria still need both sets of counts.

On a synthetic cold scan of 347,871 torrents, this reduced Node peak RSS from **560 to 303 MiB** and CPU time from **2.01 to 0.80 seconds** relative to the optimized web cache. Each scan still holds all candidate hashes in memory. Allow for several distinct searches running concurrently and check Redis latency under load.

Redis 7 can run the read-only batch in groups of up to 512 keys. If `EVAL_RO` is unavailable or denied, Trackarr uses pipelined reads and waits one minute before trying the command again. Existing keys and permissions can stay as they are. See the [benchmark details](https://github.com/florianjs/trackarr/blob/main/tests/load/README.md#large-catalogue-completion-reads-21-december-2026).

## Large installations, 20 December 2026

Size the website by concurrent journeys, the tracker by active peers and their renewal intervals, and the database by live reads and writes. Registered accounts alone do not measure throughput. The historical table below predates the grouped reads, web changes and streaming snapshot support.

For 11,959,909 seeders and 60,747 leechers, the expected periodic rate is

```text
seeders / seed interval + leechers / download interval
600 s for both groups             20,034/s
1,200 s for seeders, 600 s for others 10,068/s
1,800 s for seeders, 600 s for others  6,746/s
```

Starts, stops, completions, retries, scrapes and clients that ignore the interval add traffic. These figures are estimates. In particular, 16,203 members recently online do not necessarily represent 16,203 people continuously browsing.

### Options to test

1. Keep the 600-second default for downloads. Try `TRACKER_SEED_INTERVAL=1200` first, then 1800 if slower credit updates are acceptable. A seeder on 1800 seconds expires after 40 minutes instead of 30. After a restart without a snapshot, the first announce establishes a new baseline. Credit resumes at the next renewal, about 30 minutes later at this interval. Warm-up only delays publication of statistics. Switching back to a shorter interval can expire old peers before they renew.
2. Set `TRACKER_MEMORY_LIMIT` and `CADDY_MEMORY_LIMIT` explicitly when needed. Both default to 1 GiB in production Compose. On 21 December, compact counters reduced median peak memory footprint for 12,020,656 synthetic peers from 3.68 to **2.94 GB** on macOS. Individual runs reached 2.88–3.12 GB and peak RSS was 3.36–3.95 GB. These figures cover swarm storage and a statistics pass. Allow additional memory for ownership, accounting, lookup caches and connections. For a first load test allow 12 GiB for the tracker and 4 GiB for Caddy on a host with sufficient spare RAM. Measure cache growth, connected clients, memory during restart and database headroom before selecting final limits.
3. Keep one active tracker for the whole swarm. Several independent tracker processes behind a round-robin proxy would split the peer lists and credit baselines. Scale stateless web workers separately, budgeting their combined database connections. Isolate TLS termination if handshake CPU competes with the website. Measure both full sign-ins and steady traffic.
4. On PostgreSQL, compare `tests/load/scale-writes.sql` on a disposable copy. The user balance updates can benefit from [space for same-page updates](https://www.postgresql.org/docs/16/storage-hot.html). A fillfactor of 75 reduced the 100,174-account statement from 2.79 to 0.94 seconds in one trial and increased the heap from 93 to 126 MiB. This tuning is optional and has not been applied automatically. Check the actual HOT update rate, WAL volume, I/O latency and vacuum activity under sustained writes.

Monitor the private `/metrics` endpoint. Watch the lookup queues and rejected reads alongside `trackarr_tracker_pending_accounting`. If the backlog rises over multiple five-second flush periods, examine database writes before increasing the worker count. Recheck against the real history size, torrent file sizes and distribution of clients per swarm.

The [reproduction notes](https://github.com/florianjs/trackarr/blob/main/tests/load/README.md) separate local component tests from mixed HTTPS tests. The synthetic database used 453,111 accounts, 347,871 torrents and one history row per member. No full-stack run at 12 million peers or 16,203 active browsers has been validated.

## Historical baseline

> [!NOTE]
> **Baseline: measured on 1 December 2026**, Trackarr 1.5.0 plus the unreleased changes on `main` (commit `547c8ae`: Node 26, postgres.js 4.2, nuxt-auth-utils 0.6). The figures describe this version. They are kept as the reference to compare later versions against: when an optimization lands, the same tests are run again and this page is updated with a new date.

### Historical sizing estimates

| Members | Peers | Server | Indicative price (Dec 2026) |
| --- | --- | --- | --- |
| up to 1,000 | up to 25,000 | 2 vCPU, 4 GB RAM, 40 GB SSD (entry VPS) | 4 to 8 € / month |
| up to 10,000 | up to 250,000 | 4 vCPU, 8 GB RAM, 80 GB SSD (mid-range VPS) | 9 to 20 € / month shared vCPU, about 85 € with dedicated vCPU |
| up to 20,000 | up to 500,000 | 8 dedicated cores, 16 to 32 GB RAM, NVMe | 100 to 190 € / month (dedicated server or dedicated-vCPU cloud) |
| 30,000 | 750,000 | 12 to 16 dedicated cores, 32 GB RAM, **plus the configuration changes below** | 140 to 280 € / month |
| 100,000 | 2,500,000 | Not reachable with the default configuration. Estimated 24 to 32 cores and 64 GB RAM on this version | 260 to 600 € / month |

The first three rows work with a plain `install.sh` install. Between 10,000 and 20,000 members the default configuration reaches its limits (see [What limits a large tracker](#what-limits-a-large-tracker)).

A tracker is sized by its **activity**, not by its member count alone. The table assumes the ratios below; with your own numbers, use the [formulas](#estimate-from-your-own-numbers).

## Load model

One "member" in the table stands for this activity, taken from a large private tracker (430,000 members, 11 million peers, 13,000 members online, 310,000 torrents):

| Per member | Value used | Real tracker |
| --- | --- | --- |
| Peers (torrents being seeded or downloaded) | 20 to 25 | 25.6 |
| Members with the site open at peak | 5 % | 3 % |
| Torrents on the site | 2 | 0.7 |
| *arr integrations (Torznab) | 20 % of members, one request every 15 minutes | not known |

What the server actually receives:

- **Announces per second** = peers ÷ announce interval. With the default interval (`TRACKER_INTERVAL=600` seconds), 2 million peers send 3,333 announces per second. At 1,800 seconds, a common value on large trackers, the same swarm sends 1,111.
- **Open tabs**: when measured, a visible home tab sent 17 requests per minute without any clicks. The 15 shoutbox polls per minute now run only on the dedicated Shoutbox page. A member browsing adds a page every 20 to 40 seconds, which is 5 to 10 requests.
- **Logins**: negligible in normal use. After an update that signs everyone out, 5 % of the members sign in again within minutes (17 logins per second for 100,000 members).

## What was measured

The stack was installed with `install.sh` (Caddy with HTTPS, PgBouncer, PostgreSQL, Redis, the Rust tracker, the app) in a virtual machine, pinned to a fixed number of CPU cores to stand for a server of that size. A load generator on the other cores played the announces (one new HTTPS connection per announce, as BitTorrent clients do), the open tabs (requests recorded from a real browser), logins and Torznab requests. Each simulated member had its own IP address.

Targets: 95 % of web requests under 500 ms, less than 1 % of errors, no container killed.

| Members | Load | Cores | Result | CPU used | RAM used |
| --- | --- | --- | --- | --- | --- |
| 100 | 3 announces/s, 5 tabs | 1 | Pass. Pages under 50 ms | 0.03 core | 0.3 GB |
| 1,000 | 33 announces/s, 50 tabs | 1 | Pass. Pages under 50 ms (p95) | 0.14 core | 0.3 GB |
| 10,000 | 333 announces/s, 500 tabs | 1 | **Too slow**: p95 between 0.5 and 1 s, server-rendered pages up to 3.5 s | 0.74 core | 0.8 GB |
| 10,000 | 333 announces/s, 500 tabs | 2 | Pass. Pages 90 to 180 ms (p95) | 1.0 core | 0.8 GB |
| 30,000 | 1,000 announces/s, 1,500 tabs | 6 | **Saturated** even with the changes below: p95 above 10 s | 5.6 cores | 3.1 GB |
| 100,000 | 3,333 announces/s, 5,000 tabs | 7 | **Fails.** Not a valid measurement either: the test machine could not generate and serve this load at once | | |

RAM is what the containers use. Add the operating system, the disk cache PostgreSQL relies on, and the image build (the installer builds on the server; the build was not measured, 4 GB is a safe floor).

The rows up to 10,000 members ran on the default configuration. The 30,000 row needed four changes to run at all: a larger PgBouncer pool, more file descriptors and memory for Caddy and the tracker, four indexes on the forum tables, and four instances of the app behind Caddy.

### Reference CPU

"Core" above means one core of the test machine (Apple M1 Pro, 2021). A shared vCPU on an entry VPS is often 1.5 to 3 times slower, and several tenants share it. To compare your server, run this on it:

```bash
docker run --rm --cpuset-cpus 0 node:26-alpine node -e "
const c=require('crypto');let t=Date.now(),n=0;
while(Date.now()-t<4000){c.scryptSync('x','s'+n,32,{N:16384,r:8,p:1});n++}
console.log((n/4).toFixed(1)+' logins/s per core')"
```

The test machine scores **33**. A server scoring 16 needs twice the cores of the tables on this page. The "Quick answer" table already doubles the measured need, for slower vCPUs and for peaks.

## Estimate from your own numbers

Costs measured per unit of load, in reference cores:

| Load | CPU | Where it goes |
| --- | --- | --- |
| 1,000 announces per second over HTTPS | 1.0 core | Caddy 0.6 (one TLS handshake per announce), tracker 0.15, PostgreSQL 0.1, PgBouncer 0.05 |
| 1,000 open tabs, small database (20,000 torrents) | 1.5 cores | app 0.9, PostgreSQL 0.4, Caddy 0.2 |
| 1,000 open tabs, large database (200,000 torrents) | 4 cores | PostgreSQL 2.3, app 1.1. Drops to 2.1 cores with the forum indexes |
| 1 login per second | 0.04 core | scrypt, about 45 ms each |

```
announces per second = peers ÷ TRACKER_INTERVAL
cores  ≈ announces per second ÷ 1,000 + open tabs ÷ 1,000 × (1.5 to 4)
         then × 2 for peaks and slower processors
RAM    ≈ 1.5 GB + 300 bytes per peer + 100 KB per open connection + database cache
disk   ≈ 40 KB per torrent (typical .torrent file) + 0.45 KB per completed download + 1 KB per member
```

Memory per component:

| Component | Measured | Default limit |
| --- | --- | --- |
| Tracker | 300 bytes per peer: 600 MB for 2 million peers | 1 GB (about 3.3 million peers) |
| Caddy | about 100 KB per open connection | 256 MB (about 2,500 connections) |
| App | 130 to 270 MB per instance | 1 GB |
| PostgreSQL | 230 MB at 10,000 members, 735 MB at 100,000 | 2 GB |
| Redis | 5 MB at 10,000 members, 31 MB at 100,000 | 512 MB |

Database on disk: 110 MB at 10,000 members and 1 GB at 100,000 in the test data, which had small `.torrent` files and 10 completed downloads per member. Real `.torrent` files (stored in the database) and a longer download history dominate: the tracker used as an example above (310,000 torrents, 34.5 million completed downloads) would need about 28 GB.

**Example.** 50,000 members, 1.2 million peers, 1,500 members online, interval of 1,800 seconds: 667 announces per second (0.7 core) plus 1,500 tabs on a large database (3 to 6 cores) gives 4 to 7 cores busy, so 8 to 14 cores with the margin, 32 GB of RAM, and the configuration changes below.

## VPS or dedicated server

| | Shared-vCPU VPS | Dedicated-vCPU cloud | Dedicated server |
| --- | --- | --- | --- |
| Fits | up to 10,000 members | 10,000 to 30,000 | 20,000 and more |
| Price for 4 vCPU, 8 GB | 9 to 20 € / month | about 85 € / month (4 vCPU, 16 GB) | |
| Price for 8 cores | 20 to 70 € / month (8 vCPU, 16 to 24 GB) | about 140 € / month (8 vCPU, 32 GB) | 100 to 190 € / month (8 cores, 64 GB) |
| Price for 16 cores | | about 275 € / month (16 vCPU, 64 GB) | 260 to 450 € / month (16 cores, 128 GB) |
| Processor | shared with other customers: latency varies | reserved | whole machine, fastest cores, local NVMe |
| Good to know | cheapest way to start; resize when needed | resizes in minutes | setup fee, hardware is yours to watch |

Prices are orders of magnitude read in December 2026 from public price lists and comparisons (Hetzner CX, CPX, CCX and AX lines, OVHcloud VPS range). They changed several times in 2026 and sources disagree: check the provider's page before ordering.

The announce path is the part that grows fastest and it is pure CPU. A dedicated server gives more of it per euro once the shared VPS sizes are outgrown. Below 10,000 members a VPS is enough and far cheaper.

## What limits a large tracker

Found during the audit, in the order they are hit. They are the starting list for the next optimizations.

1. **The stack freezes and does not recover when PostgreSQL connections run out.** PgBouncer gives 20 server connections to the app and the tracker together. A login runs in a transaction that also reads a setting outside of it: under load, the 20 connections end up held by logins waiting for each other. Five minutes after the load stopped, they were still stuck and every instance unhealthy, until a restart. Seen from about 10 logins per second on a busy database.
2. **Missing indexes on the forum tables** (`forum_topics`, `forum_posts`, `torrent_comments`). At 120,000 posts, "latest topics" costs 79 ms per call. Four indexes halved the CPU for 500 tabs (2 cores to 1) and brought the p95 from 800 ms to 100 ms.
3. **The torrent list counts every torrent on each page**: 40 to 66 ms at 200,000 torrents, 70 % of the remaining database time.
4. **Caddy is limited to 256 MB**: it is killed around 2,500 open connections.
5. **File descriptors**: the tracker and the app run with the container default of 1,024 open files. The tracker refuses connections beyond that, although it is configured for 10,000.
6. **The app is one Node.js process**, so one core: about 900 to 1,500 open tabs. Four instances behind Caddy worked in the test, the app is already built for it (sessions are stateless, jobs take a lock in Redis). The compose file does not offer it yet.
7. **Shoutbox polling**: 15 of the 17 background requests per minute of an open home page. Each one reads the session and the account.
8. **One TLS handshake per announce**: 60 % of the cost of an announce. Raising `TRACKER_INTERVAL` from 600 to 1,800 seconds divides the announce load by three.

Not a limit: the Rust tracker itself (0.15 core per 1,000 announces per second, 300 bytes per peer) and Redis.

## Limits of this audit

- One machine ran both the stack and the load generator (10 cores). Results are solid up to 10,000 members. The 30,000 run saturated the 6 cores given to the stack. The 100,000 figures are extrapolated from the per-unit costs, not measured end to end.
- The reference core is faster than most VPS processors: use the score above to convert.
- The share of open tabs that sit on a page with the shoutbox (40 % here) weighs a lot on the web load and is an assumption.
- Not covered: image and avatar uploads, the upload assistant, admin pages, the high-availability setup, IPv6, attacks.
