---
description: Explore Trackarr v2 benchmarks for concurrent browsing, tracker traffic, CPU and memory. Compare builds and see how to reproduce the tests.
outline: 2
---

<script setup>
import AnnounceRate from '../.vitepress/theme/AnnounceRate.vue'
import BenchmarkChart from '../.vitepress/theme/BenchmarkChart.vue'

const capacity = [
  { name: 'Page', unit: 'ms', values: [39, 32, 34, 41, 136],
    takeaway: 'At 800 open tabs, 95% of pages finished within 136 ms. The target was 500 ms.' },
  { name: 'Sign-in', unit: 'ms', values: [58, 68, 67, 98, 275],
    takeaway: 'Sign-ins took longer than page loads at every step. Their p95 rose from 98 ms to 275 ms as the number of tabs doubled from 400 to 800.' },
  { name: 'Announce', unit: 'ms', values: [5, 4, 5, 8, 45],
    takeaway: 'At a target of 533 announces per second, 95% of announces finished within 45 ms. The generator missed 0.38% of scheduled starts.' },
]
const latency = [
  { name: 'Navigation', unit: 'ms', target: 500, values: [2292, 2617, 308],
    takeaway: 'Only the final minute met the 500 ms target. Across the whole run, navigation p95 was 2,356 ms.' },
  { name: 'Web request', unit: 'ms', values: [1885, 1674, 201],
    takeaway: 'One navigation can trigger several requests. In the final minute, 95% of individual requests finished within 201 ms.' },
  { name: 'Sign-in', unit: 'ms', values: [5123, 11617, 566],
    takeaway: 'Sign-ins were the slowest step. Their p95 reached 11.6 seconds as the server worked through the queue.' },
]
const releases = [
  { name: 'Statistics', unit: 's', values: [2.24, 1.07],
    takeaway: 'Computing site statistics took 52% less time in v2.1.0 than in v1.5.0.' },
  { name: 'Load peers', unit: 's', values: [13.79, 10.41],
    takeaway: 'Populating the tracker with 12 million peers took 25% less time in v2.1.0.' },
  { name: 'Memory', unit: 'GB', values: [3.55, 2.87],
    takeaway: 'The macOS peak footprint fell by 19%. Peak resident memory (RSS) rose from 3.52 to 3.63 GB. Check both on your server before reducing RAM.' },
]
</script>

# Trackarr benchmarks {#server-sizing}

These v2 tests measure browsing, tracker traffic and memory use. For a monthly price, [estimate your server budget for up to 500,000 members](./server-costs). To test your own server, [run the capacity test](./test-your-server) and share its report.

In the charts, **p95** is the time within which 95% of the recorded operations finished. Shorter bars are better.

## Capacity on 3 vCPUs and 8 GB of RAM {#capacity-3-vcpu}

Trackarr 2.8.2 passed all five steps up to **16,000 simulated members** on 30 December 2026. At that load, 800 members browsed at once while the generator scheduled 533 announces per second. The test stopped at the configured cap. The script estimated at least 17,000 members without the generator, but the run did not measure that load.

<BenchmarkChart
  title="Response time by simulated membership · p95"
  :labels="['1,000 members', '2,000 members', '4,000 members', '8,000 members', '16,000 members']"
  :metrics="capacity"
/>

| Members | Open tabs | Target announces/s | Host CPU | Peak service RAM |
| ---: | ---: | ---: | ---: | ---: |
| 1,000 | 50 | 33 | 9% | 312 MiB |
| 2,000 | 100 | 67 | 16% | 366 MiB |
| 4,000 | 200 | 133 | 28% | 453 MiB |
| 8,000 | 400 | 267 | 53% | 582 MiB |
| 16,000 | 800 | 533 | 90% | 1,014 MiB |

At the last step, the test services used **1.88 vCPUs** and the generator used **0.76 vCPU**. The report shows 0.00% errors at every step. The generator missed 0.38% of scheduled announces at 16,000 members and none at the lower steps.

::: details Test conditions
The [capacity test](./test-your-server) ran with `--max-members 16000` on a Debian 13 VPS with three Intel Skylake vCPUs and 7,941 MiB of RAM. The test used a separate installation alongside nine live containers. Host CPU includes those containers and the load generator. Peak service RAM covers only the six services under test.

Each member announced 20 torrents every ten minutes and 5% of members browsed at once. Each step included a 75-second measurement window after warm-up. The script counted missed starts over the whole step.
:::

<a href="../benchmarks/trackarr-capacity-20261230-170245.txt" download="trackarr-capacity-20261230-170245.md">Download the full capacity report (Markdown)</a>

## Browsing under load {#v20-costs}

In the 20–21 December 2026 tests, **1,000 tabs signed in successfully** while the tracker handled 134 HTTPS announces per second. The site slowed down during sign-ins. Select a metric to see how quickly it recovered.

<BenchmarkChart
  title="Response time as 1,000 tabs sign in · p95"
  :labels="['Opening tabs · 0–210 s', 'Clearing the queue · 210–300 s', 'Final minute · 240–300 s']"
  :metrics="latency"
/>

The final minute is part of the preceding 90 seconds. These timings exclude browser rendering and static assets.

### What can a small VPS handle?

| Service CPUs | Browsing tabs | Announces/s | Navigation p95 after sign-ins |
| ---: | ---: | ---: | ---: |
| 2 | 150 | 100 | 408 ms |
| 2 | 225 | 100 | 372 ms |
| 4 | 1,000 | 134 | 308 ms |

Start with **150 tabs and 100 announces/s** when testing two shared vCPUs. At 225 tabs, another run measured 526 ms even after sign-ins. The rows use different builds and time windows, so the shorter times at higher loads do not imply that adding visitors speeds up the site.

::: details Test conditions and memory use
The shared Xeon E5-2680 v2 hosts had 3.8 GiB and 5.8 GiB of RAM respectively. Each reserved one additional vCPU for the announce generator. The larger test ran two Nuxt processes. All three runs completed without HTTP errors or missed starts.

- **150 tabs** — final 75 seconds, with a sampled service memory peak of 557 MiB during the hold.
- **225 tabs** — last 80 seconds, with 925 ms navigation p95 during the first 80 seconds and 614 MiB peak service memory overall.
- **1,000 tabs** — final 60 seconds of a five-minute run. All 29,030 web requests and 41,809 announces succeeded. Peak service memory was 1,231 MiB across the run, excluding the host and generators.

The [mixed HTTPS tests](https://github.com/florianjs/trackarr/blob/main/tests/load/README.md#higher-web-concurrency-with-active-accounting) used 10,000 accounts, 20,000 torrents and 200,000 resident peers. The generators set the announce rate independently. Renewing all those peers every ten minutes would require 333/s. A separate 500-tab trial at that rate missed scheduled starts and exceeded the navigation target.
:::

### Where did the CPU go? {#five-vcpu-shared-vps-21-december-2026}

<BenchmarkChart
  title="Average vCPUs used · final minute at 1,000 tabs"
  :labels="['Website · Nuxt', 'Database · PostgreSQL', 'HTTPS proxy · Caddy', 'Connection pool · PgBouncer', 'Cache · Redis', 'Tracker · Rust']"
  :metrics="[{ name: 'CPU', unit: 'vCPU', values: [1.14, 0.61, 0.61, 0.15, 0.05, 0.11],
    takeaway: 'The services averaged about 2.65 of 4 available vCPUs. The website used roughly ten times as much CPU as the tracker in this window.' }]"
/>

## One CPU core, the full stack {#one-core}

On 27 December 2026 version 2.6 ran on **a single vCPU** of a small x86 VPS: Caddy, Nuxt, PgBouncer, PostgreSQL, Redis and the tracker together, with **40 announces per second** in the background.

| Open tabs | CPU used | Web request p95 | Page p95 | Service memory |
| ---: | ---: | ---: | ---: | ---: |
| 60 | 0.21 core | 109 ms | 206 ms | 260 MB |
| 120 | 0.31 core | 85 ms | 131 ms | 273 MB |
| 180 | 0.41 core | 129 ms | 185 ms | 314 MB |

Every web request and announce succeeded. Between 60 and 180 tabs, 60 more tabs cost about 0.1 core. An earlier build saturated the core at 300 tabs, with a p95 above 10 seconds, so do not extend this line further.

::: details Test conditions, and 2.6 against 2.5.5
Each run lasted 75 seconds after a 75-second warm-up: four runs at 120 tabs, two at 60 and at 180. Memory excludes the operating system and file caches. The catalogue was small (4,000 torrents, 2,000 members) and the visitors were already signed in: sign-ins cost much more.

Version 2.5.5 ran at the same time on another core, and the two cores were swapped between runs. At 120 tabs, 2.6 used 3% more CPU in total (0 to 6% depending on the run), with similar response times. Part of it is that 2.6 checks in the database, on each request, whether a feature is still turned on. At 180 tabs the difference was 6 and 13%, over two runs only.
:::

## Announce traffic {#one-million-resident-peers-21-december-2026}

**One million peers fit in memory on a 5.8 GiB VPS.** Could they all check in on time? The better of the final two 90-second HTTPS runs delivered 29,959 valid responses and missed 12 scheduled starts. The website was idle.

<BenchmarkChart
  title="One million peers · announces per second"
  :labels="['Required · 10 min for all peers', 'Required · 30 min for seeds, 10 min for downloads', 'Required · 60 min for seeds, 10 min for downloads', 'Delivered · test targeting 333/s']"
  :metrics="[{ name: 'Traffic', unit: '/s', values: [1667, 667, 417, 332.9],
    takeaway: 'Even hourly seed renewals need about 25% more than the tested rate. The test did not establish the maximum throughput of this server.' }]"
/>

### What caused the pauses? {#maintenance-and-client-limits}

[Batching Redis updates and skipping unnecessary scans](https://github.com/florianjs/trackarr/pull/227) cut the longest tracker health check during maintenance from **925–980 ms to 16–23 ms** in two trials per build. Local port limits on the load generator also slowed down new connections.

::: details Tracker setup, proxy tests and missed requests
On the 5-vCPU shared VPS, a [compact tracker build](https://github.com/florianjs/trackarr/pull/222) restored 899,859 seeders and 100,141 leechers across 50,000 active accounts. PostgreSQL held 500,000 registered accounts and 347,871 torrents. This test ran the tracker, PostgreSQL, Redis and an HTTPS proxy. It excluded website traffic and sign-ins.

At 333 fresh HTTPS announces/s, six 20-second runs delivered 39,907 successful requests and missed 58 starts. The tracker used about 237–239 MiB of anonymous memory at the end of those runs. A separate 75-second HAProxy run at 500/s delivered 37,137 successful requests and missed 364 starts. Mean CPU usage over the target duration was 1.08 cores for HAProxy, 0.79 for PostgreSQL and 0.27 for Rust. The load generator shared a CPU with the database.

Two longer Nginx runs targeting 333/s delivered 317 and 319/s over 90 seconds. Both missed scheduled starts even when the generator had separate CPUs. Use these as stress results. They cannot establish a reliable operating point.

The client still missed starts. With the same tracker build, widening the port range **only inside the generator** reduced connection p95 from 214–233 ms to 2.4 ms. Check the generator's CPU, connection times and local ports before attributing missed starts to the server.

After correcting a Redis timeout, two more runs at 333/s delivered 29,926 and 29,959 valid responses with HTTPS p95 of 36.9 and 33.9 ms. Raising the PostgreSQL memory limit from 950 to 1,650 MiB coincided with fewer missed starts (44 then 12). The second run also had a warmer cache and less competition for CPU. Repeat the [same test](https://github.com/florianjs/trackarr/blob/main/tests/load/README.md#maintenance-and-generator-limits-21-december-2026) on your own database before paying for extra RAM.

See the [proxy comparison](https://github.com/florianjs/trackarr/blob/main/tests/load/README.md#one-million-resident-peers-on-a-shared-vps-21-december-2026).
:::

## v1.5 vs v2.1 {#version-comparison}

The same Mac ran each version three times with **12,020,656 synthetic peers**. The chart compares median results for the Rust tracker alone. Shorter bars are better.

<BenchmarkChart
  title="In-memory tracker · 21 December 2026"
  :labels="['v1.5.0', 'v2.1.0']"
  :metrics="releases"
/>

These tests cover 347,871 torrents and 453,111 owners. They exclude website traffic, TLS, databases, lookup caches and sustained renewals. [See the six runs and test method](https://github.com/florianjs/trackarr/blob/main/tests/load/README.md#v150-vs-v210-21-december-2026).

::: details Earlier audit and intermediate builds
The earlier audit used a commit after v1.5.0. The table preserves those measurements separately from the release comparison above. Each row gives the median of three runs. Memory is the macOS peak footprint in decimal GB.

| Tracker build | Peak footprint | Load all peers | Compute site statistics |
| --- | ---: | ---: | ---: |
| v1.5 audit · [547c8ae](https://github.com/florianjs/trackarr/commit/547c8ae) | 3.44 GB | 13.42 s | 2.11 s |
| v2.0.0 release · [fa896f0](https://github.com/florianjs/trackarr/commit/fa896f0) | 3.55 GB | 13.43 s | 2.15 s |
| v2 after the first optimizations · [56aa41e](https://github.com/florianjs/trackarr/commit/56aa41e) | 3.68 GB | 10.55 s | 1.07 s |
| v2 with compact counters · [5d88fe3](https://github.com/florianjs/trackarr/commit/5d88fe3) | 2.94 GB | 10.26 s | 1.05 s |

The first two builds used the same swarm code. Their small difference illustrates run-to-run variation. Later builds also keep a per-owner credit clock in the swarm. Compared with the v1.5 audit, the compact build used about 15% less peak footprint and took about half the time to compute statistics. These measurements exclude the web app, TLS, databases, lookup caches and sustained renewals. They do not predict the monthly bill.
:::

## Test your workload {#estimate-from-your-own-numbers}

Enter peer counts and intervals in seconds. The calculator adds seeders divided by their interval to leechers divided by theirs. The result is an average before starts, stops, completions, scrapes and retries.

<AnnounceRate />

For 180,000 seeders and 20,000 leechers, increasing only the seed interval from 600 to 1,800 seconds reduces estimated renewals from 333.33 to 133.33/s. At 3,600 seconds it falls to 83.33/s. See [the trade-offs](#options-to-test) before changing intervals.

When testing a server, measure the login surge and steady browsing separately. Record delivered announces, missed starts, p95, CPU by service, peak memory, disk latency and the accounting backlog. Keep the same workload and measurement windows for each version.

### Large installations {#large-installations-20-december-2026}

Keep one active tracker for the whole swarm. Scale web workers separately and check the database write backlog before adding workers.

::: details Example with 12 million peers and four seed intervals
For 11,959,909 seeders and 60,747 leechers, the expected periodic rate is

```text
seeders / seed interval + leechers / download interval
600 s for both groups             20,034/s
1,200 s for seeders, 600 s for others 10,068/s
1,800 s for seeders, 600 s for others  6,746/s
3,600 s for seeders, 600 s for others  3,423/s
```

Starts, stops, completions, retries, scrapes and clients that ignore the interval add traffic. These figures are estimates. In particular, 16,203 members recently online do not necessarily represent 16,203 people continuously browsing.
:::

### Options to test

**Hourly seeds** — `TRACKER_SEED_INTERVAL=3600` keeps downloads at their configured interval (10 minutes by default). A seeder expires after 70 minutes. Each renewal credits at most 60 minutes of seed time. Choose a shorter interval if clients need room for delays.

::: details Intervals, memory limits, web workers and PostgreSQL
1. Keep the 600-second default for downloads. Try `TRACKER_SEED_INTERVAL=1200` first, then 1800 if slower credit updates are acceptable. A seeder on 1800 seconds expires after 40 minutes instead of 30. After a restart without a snapshot, the first announce establishes a new baseline. Credit resumes at the next renewal, about 30 minutes later at this interval. Warm-up only delays publication of statistics. Switching back to a shorter interval can expire old peers before they renew.
2. Set `TRACKER_MEMORY_LIMIT` and `CADDY_MEMORY_LIMIT` explicitly when needed. Both default to 1 GiB in production Compose. On 21 December, compact counters reduced median peak memory footprint for 12,020,656 synthetic peers from 3.68 to **2.94 GB** on macOS. Individual runs reached 2.88–3.12 GB and peak RSS was 3.36–3.95 GB. These figures cover swarm storage and a statistics pass. Allow additional memory for ownership, accounting, lookup caches and connections. For a first load test allow 12 GiB for the tracker and 4 GiB for Caddy on a host with sufficient spare RAM. Measure cache growth, connected clients, memory during restart and database headroom before selecting final limits.
3. Keep one active tracker for the whole swarm. Several independent tracker processes behind a round-robin proxy would split the peer lists and credit baselines. Scale stateless web workers separately, budgeting their combined database connections. Isolate TLS termination if handshake CPU competes with the website. Measure both full sign-ins and steady traffic.
4. On PostgreSQL, compare `tests/load/scale-writes.sql` on a disposable copy. The user balance updates can benefit from [space for same-page updates](https://www.postgresql.org/docs/16/storage-hot.html). A fillfactor of 75 reduced the 100,174-account statement from 2.79 to 0.94 seconds in one trial and increased the heap from 93 to 126 MiB. This tuning is optional and has not been applied automatically. Check the actual HOT update rate, WAL volume, I/O latency and vacuum activity under sustained writes.

Monitor the private `/metrics` endpoint. Watch the lookup queues and rejected reads alongside `trackarr_tracker_pending_accounting`. If the backlog rises over multiple five-second flush periods, examine database writes before increasing the worker count. Recheck against the real history size, torrent file sizes and distribution of clients per swarm.

The [reproduction notes](https://github.com/florianjs/trackarr/blob/main/tests/load/README.md) separate local component tests from mixed HTTPS tests. The synthetic database used 453,111 accounts, 347,871 torrents and one history row per member. No full-stack run at 12 million peers or 16,203 active browsers has been validated.
:::

<span id="website-cpu-21-december-2026"></span>

::: details Homepage rendering and CPU
Nuxt can read the dashboard, notices, categories, public statistics, branding and appearance on the current page request. Protected reads still check the member session. This saves CPU on a full page load. In-browser navigation continues to use the API.

On a local production build, eight signed-in sessions loaded the homepage concurrently. Median Node CPU time per page fell from **11.04 to 9.24 ms**. Throughput rose from 121 to 156 pages/s and p95 fell from 82 to 62 ms. Peak process RSS was similar at 436 and 430 MiB. The [test procedure](https://github.com/florianjs/trackarr/blob/main/tests/load/README.md#authenticated-homepage-rendering-21-december-2026) excludes login, TLS and tracker traffic.

For a first CPU estimate, multiply full homepage loads per second by CPU seconds per page measured on your hardware. At 50 loads/s and 9.24 ms per render, Node alone would consume about 0.46 of one core. Budget separately for API requests, sign-ins, TLS, PostgreSQL and Redis. Use a mixed test to check latency during bursts.
:::

<span id="large-catalogue-searches-21-december-2026"></span>

::: details Searching 347,871 torrents
Sorting by completed downloads can require reading a counter for every matching torrent, even for a 25-row page. For more than 100,000 candidates, Trackarr can defer seeder and leecher counts until the page is known. This applies when the sort or filters need completions and neither uses swarm counts. Smaller searches keep the normal cache. Searches combining completion and swarm criteria still need both sets of counts.

On a synthetic cold scan of 347,871 torrents, this reduced Node peak RSS from **560 to 303 MiB** and CPU time from **2.01 to 0.80 seconds** relative to the optimized web cache. Each scan still holds all candidate hashes in memory. Allow for several distinct searches running concurrently and check Redis latency under load.

Redis 7 can run the read-only batch in groups of up to 512 keys. If `EVAL_RO` is unavailable or denied, Trackarr uses pipelined reads and waits one minute before trying the command again. Existing keys and permissions can stay as they are. See the [benchmark details](https://github.com/florianjs/trackarr/blob/main/tests/load/README.md#large-catalogue-completion-reads-21-december-2026).
:::

<span id="database-space-versus-write-speed-21-december-2026"></span>

::: details Database space and write speed
On two fresh copies of 50,000 accounts, reducing the PostgreSQL `users` fillfactor from 100 to 75 increased initial heap size from 10 to 14 MiB. The median time for a batch of 2,500 credit updates fell from 174 to 77 ms, but the slowest batch rose from 255 to 406 ms. Before changing an existing table, compare sustained write latency, disk usage and the share of updates that already fit on the same page. This experiment left production settings unchanged.
:::

## Cost history {#historical-sizing-estimates}

Use the [v2 budget calculator](./server-costs) for current estimates. Hardware, hosting prices and test conditions changed between releases. The [same-machine comparison](#version-comparison) shows how the tracker changed on a fixed workload.

::: details Earlier v2 VPS prices · 21 December 2026
**Archived French price snapshot, 21 December 2026.** The first v2 guide used these starting prices including VAT. See [the current v2 budget model](./server-costs#what-to-budget) for the updated price reference.

| Archived example | Advertised resources | Starting monthly price |
| --- | --- | ---: |
| VPS-1, smaller browsing workload | 2 vCores, 4 GB RAM, 40 GB NVMe | €4.57 |
| VPS-2, more room for web workers and the database | 4 vCores, 8 GB RAM, 75 GB NVMe | €8.65 |
| VPS-3, additional headroom for traffic spikes | 6 vCores, 12 GB RAM, 100 GB NVMe | €12.48 |

The original prices are preserved for historical comparison. Processor speed, shared CPU contention, backups and database growth can change the choice. None of these exact plans has been benchmarked here.
:::

### v1.5 costs {#v15-costs}

::: details Original estimates for 1,000 to 100,000 members · 1 December 2026
The original budget assumed 20–25 peers per member and 5% of members browsing at peak. These are the original estimates for `547c8ae`, which included changes after the v1.5.0 tag. The larger tiers were projections. They do not establish current capacity.

| Members | Peers | Server | Indicative price (Dec 2026) |
| --- | --- | --- | --- |
| up to 1,000 | up to 25,000 | 2 vCPU, 4 GB RAM, 40 GB SSD (entry VPS) | 4 to 8 € / month |
| up to 10,000 | up to 250,000 | 4 vCPU, 8 GB RAM, 80 GB SSD (mid-range VPS) | 9 to 20 € / month shared vCPU, about 85 € with dedicated vCPU |
| up to 20,000 | up to 500,000 | 8 dedicated cores, 16 to 32 GB RAM, NVMe | 100 to 190 € / month (dedicated server or dedicated-vCPU cloud) |
| 30,000 | 750,000 | 12 to 16 dedicated cores, 32 GB RAM, **plus the changes in the original audit** | 140 to 280 € / month |
| 100,000 | 2,500,000 | Not reachable with the default configuration. Estimated 24 to 32 cores and 64 GB RAM on this version | 260 to 600 € / month |

**How to compare releases.** On the historical M1 Pro VM, two cores handled 500 tabs and 333 announces/s. The v2 shared VPS tests used different processors, traffic mixes and reporting windows. Comparing the two price tables directly would combine hosting price changes with software changes. Use the same host, load and latency budget to claim a saving. See the [original audit](#historical-baseline) and [load-test records](https://github.com/florianjs/trackarr/blob/main/tests/load/README.md).
:::

### Original audit {#historical-baseline}

::: details Archived v1.5 workload, hardware and limits · 1 December 2026
This section describes the v1.5 audit at [547c8ae](https://github.com/florianjs/trackarr/tree/547c8ae). Its bottlenecks, container limits, workload assumptions and prices describe that build. Several issues have since been fixed. Use the [version history](#historical-sizing-estimates) for newer measurements.

### Load model

One "member" in the v1.5 table stands for this activity, taken from a large private tracker (430,000 members, 11 million peers, 13,000 members online, 310,000 torrents):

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

### What was measured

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

#### Reference CPU

"Core" above means one core of the test machine (Apple M1 Pro, 2021). A shared vCPU on an entry VPS is often 1.5 to 3 times slower, and several tenants share it. To compare your server, run this on it:

```bash
docker run --rm --cpuset-cpus 0 node:26-alpine node -e "
const c=require('crypto');let t=Date.now(),n=0;
while(Date.now()-t<4000){c.scryptSync('x','s'+n,32,{N:16384,r:8,p:1});n++}
console.log((n/4).toFixed(1)+' logins/s per core')"
```

The test machine scores **33**. A server scoring 16 needs twice the cores of the tables on this page. The v1.5 table already doubles the measured need, for slower vCPUs and for peaks.

### Historical cost model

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

| Component | Measured | Default limit in the original audit |
| --- | --- | --- |
| Tracker | 300 bytes per peer: 600 MB for 2 million peers | 1 GB (about 3.3 million peers) |
| Caddy | about 100 KB per open connection | 256 MB (about 2,500 connections) |
| App | 130 to 270 MB per instance | 1 GB |
| PostgreSQL | 230 MB at 10,000 members, 735 MB at 100,000 | 2 GB |
| Redis | 5 MB at 10,000 members, 31 MB at 100,000 | 512 MB |

Database on disk: 110 MB at 10,000 members and 1 GB at 100,000 in the test data, which had small `.torrent` files and 10 completed downloads per member. Real `.torrent` files (stored in the database) and a longer download history dominate: the tracker used as an example above (310,000 torrents, 34.5 million completed downloads) would need about 28 GB.

**Example.** 50,000 members, 1.2 million peers, 1,500 members online, interval of 1,800 seconds: 667 announces per second (0.7 core) plus 1,500 tabs on a large database (3 to 6 cores) gives 4 to 7 cores busy, so 8 to 14 cores with the margin, 32 GB of RAM, and the configuration changes below.

### VPS or dedicated server

| | Shared-vCPU VPS | Dedicated-vCPU cloud | Dedicated server |
| --- | --- | --- | --- |
| Fits | up to 10,000 members | 10,000 to 30,000 | 20,000 and more |
| Price for 4 vCPU, 8 GB | 9 to 20 € / month | about 85 € / month (4 vCPU, 16 GB) | |
| Price for 8 cores | 20 to 70 € / month (8 vCPU, 16 to 24 GB) | about 140 € / month (8 vCPU, 32 GB) | 100 to 190 € / month (8 cores, 64 GB) |
| Price for 16 cores | | about 275 € / month (16 vCPU, 64 GB) | 260 to 450 € / month (16 cores, 128 GB) |
| Processor | shared with other customers: latency varies | reserved | whole machine, fastest cores, local NVMe |
| Good to know | cheapest way to start; resize when needed | resizes in minutes | setup fee, hardware is yours to watch |

Prices are orders of magnitude read in December 2026 from public price lists and comparisons. They changed several times in 2026 and sources disagree: check the provider's page before ordering.

The announce path is the part that grows fastest and it is pure CPU. A dedicated server gives more of it per euro once the shared VPS sizes are outgrown. Below 10,000 members a VPS is enough and far cheaper.

### What limits a large tracker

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

### Limits of this audit

- One machine ran both the stack and the load generator (10 cores). Results are solid up to 10,000 members. The 30,000 run saturated the 6 cores given to the stack. The 100,000 figures are extrapolated from the per-unit costs, not measured end to end.
- The reference core is faster than most VPS processors: use the score above to convert.
- The share of open tabs that sit on a page with the shoutbox (40 % here) weighs a lot on the web load and is an assumption.
- Not covered: image and avatar uploads, the upload assistant, admin pages, the high-availability setup, IPv6, attacks.
:::

## HTTP announces during recovery

For a short functional check of unequal contributions, run `bash tests/federation/lab.sh --partition --load --quick --asymmetric`. Each recovery sends eight encrypted catalogue envelopes to each of D and E over loopback TCP. B starts with 64 KiB/s of recovery capacity and C with 192 KiB/s. After four entries per recipient, C drops to 64 KiB/s. B keeps its original limit. The lab operator assigns the batches and spaces the sends. There is no automatic production failover.

Open `http-1.json` and `http-2.json` under the printed results directory. Each `recovery.batches[].sent` lists D then E. Slot 0 is B and slot 1 is C. Check the byte totals, monotonic delivery times and recovery limits against the site ledgers. Each recipient should receive one envelope from B and three from C, followed by two from each. The small exercise checks transfer integrity and accounting. It cannot certify sustained throughput or latency on separate machines.

Run `bash tests/federation/lab.sh --partition --load` separately from other tests. It starts three release trackers and schedules 500, 100 and 200 local HTTP announces per second, doubling the rates for the first second of every eight-second window. Each tracker uses two synthetic accounts and 32 warmed torrents. No real member addresses are exchanged.

The driver alternates healthy links and a one-way outage. B and C also reconstruct two catalogues in half the windows. Inspect `comparison` in the newest `e2e-results/federation/http-load/run-*/report.json`. Compare each site with and without recovery under the same network condition. The full run flags increases or variation between controls above 5% at p95 or 10% at p99. Check the generator's scheduling delay alongside the latency. All processes share a machine and database server. Use dedicated hardware to validate a capacity decision.

To check whether the load generator contributes to spikes, run `bash tests/federation/lab.sh --partition --load --local-trace`. It repeats the same workload with a shared client process and with one process per site. In `e2e-results/federation/http-local/run-*/report.json`, compare each layout separately. Client latency is in milliseconds and `handlerComparisonUs` is in microseconds. The per-window files show how much of each slow response elapsed inside the Rust handler. The remaining time includes transport and scheduling. Use the ordinary `--load` run to check the production build.

If a slowdown coincides with the first second, run `bash tests/federation/lab.sh --partition --load --timing`. It shifts either the burst or recovery by two seconds, keeps the request count constant across 20 ten-second windows and repeats each sequence in reverse order. In `e2e-results/federation/http-timing/run-*/report.json`, inspect `comparison[].bySecond` for the first and third seconds. Compare each recovery with its matching control. The full-window thresholds still determine the result.

To separate client round trips from Rust handler time, run `bash tests/federation/lab.sh --partition --load --generators first-alias second-alias` with two trusted Linux SSH hosts. Use Node 26 on the first and Docker with a cached `node:26-alpine` image on the second. Enable private Unix socket forwarding and synchronize the clocks. The three trackers still run on the coordinator. This lab uses a dedicated loopback-only build and synthetic accounts. In `e2e-results/federation/http-vps/run-*/report.json`, client latencies are in milliseconds and `handlerComparisonUs` latencies are in microseconds. The SSH path can add substantial variance. Use paired raw samples to investigate outliers.

To separate the three Rust trackers from both generators and the catalogue coordinator, append `--trackers third-alias` to the two-generator command. Follow the setup in `tests/federation/partition/README.md` first. The third Linux host needs Docker, logical CPUs 2 through 4 and a clock synchronized with the coordinator. Each tracker shares its assigned CPU with a local relay. Inspect `e2e-results/federation/http-split/run-*/report.json`. The two SSH hops and remote database access can add latency. Validate capacity on dedicated hardware with a network path representative of the intended deployment.

To investigate periodic spikes, append `--shift` to the two-generator command. A seven-second pause before the second half shifts traffic relative to cache expiry and settings reloads. In each `http-*.json`, inspect `traffic.reads` for batch sizes, database call durations and reload events. Compare them with per-request lookup times in `traffic.sites[].reads` (nanoseconds). Multiple requests can wait for one database read. Check the actual wait for a slow request before attributing it to a concurrent event.

To measure the effect of simultaneous torrent cache expiry, append `--warmup` to the two-generator command instead of `--shift`. Both successors recover in every window. Compare grouped and staggered loads in `traffic.prefill` under `e2e-results/federation/http-warmup/run-*/`. Check the highest number of keys requested in 100 ms and one second alongside the total SQL batch count, handler time and client latency. A smaller peak can still cost more queries.

For a three-way comparison use `--batches`. It adds four groups of eight torrents spaced 1.6 seconds apart. Both variants share the same grouped controls. In `e2e-results/federation/http-batches/run-*/report.json`, check `comparison` and `handlerComparisonUs` for the four groups and `staggered` for the individual starts.

## Peer discovery lab

Run `bash tests/federation/clients/load.sh --paired` on an idle host, separately from other tests. Use the same hardware and compiler for both versions. Read `matrix.log` and `report.md` under `e2e-results/federation/v2/paired/local/`. Save this directory before repeating the test. The shorter run without the flag still writes to `e2e-results/federation/v2/load/`.

The paired test starts four fresh processes per population. It alternates **off → on → on → off** and **on → off → off → on** between populations. Each process runs three timed trials. For each percentile the report compares the median of six trial values with discovery on to the median of six with discovery off. It also compares the higher median of the two off processes to the lower one. If those controls vary widely, repeat on quieter hardware before attributing a change to discovery.

The script exits with a nonzero status if the increase or the control spread exceeds **5% at p95** or **10% at p99** for any population. Inspect the raw log for time overruns, unexpected response sizes and incomplete processes. On Linux it also records CPU counters, reported frequencies when available and system load at each process boundary. A guest's reported frequency does not establish a fixed physical clock.

- Each fresh process restores 60,000, 120,000 or 300,000 local peers in memory. A fourth profile puts 300,000 on one torrent. A 600-second interval would average 100, 200 or 500 renewals per second respectively.
- The stress workload reuses a warmed member and 512 active torrents or one concentrated torrent. It targets 128 batches of 1,024 requests per second on one worker. After one second of warm-up, each of three trials lasts four seconds. The medians describe individual announce processing times, excluding waits between batches.
- The enabled case preloads 64 unexpired samples across eight synthetic links, or one sample on the concentrated torrent. One in eight distributed requests can see an additional IPv4 endpoint. The 96-byte compact list grows to 102 bytes, adding six address bytes and a length digit. A full local list leaves no room for extras.
- CPU and peak RSS include process setup. The benchmark excludes HTTP, database reads, partner calls, concurrent publication and recovery. These numbers alone cannot predict site capacity or establish that a live rollout is safe. Run the [client exercise](./federation-lab.md#test-two-bittorrent-clients) separately to measure actual discovery delays and message sizes.

To isolate the in-memory lookup costs, run `cargo test --manifest-path tracker/Cargo.toml --release --locked --offline --features peer-lab -- --ignored --exact discovery::tests::discovery_cost --nocapture`. This measures a negative prefix lookup, lock and clock access, a prefix collision, a matching update and the second check that selects a remote endpoint. These timings overlap and should not be added together. The prefix filter only skips lookups for unrelated approved updates. Session checks, revocation and stop handling still use the full grant record.
