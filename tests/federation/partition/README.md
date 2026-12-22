# One-way catalogue outage

Run from the repository root with the app dependencies installed, an up-to-date Nuxt build, cached Rust crates, OpenSSL, Docker and the local images `postgres:17-alpine` and `redis:7-alpine`.

```sh
npm run build
bash tests/federation/lab.sh --partition --quick
bash tests/federation/lab.sh --partition
```

The short run exercises one healthy window and one outage. The full run alternates three pairs of windows on the same services. Use an idle machine for comparisons. The first pair includes cold application caches. The test takes about two minutes including setup.

## What runs

- Three Nuxt servers listen on loopback with fresh application keys, separate PostgreSQL databases, independent Redis prefixes and a test certificate trusted only by the driver. A also runs the standard debug Rust tracker. No SSH, DNS changes, firewall rules or production database are required.
- The applications start before any links exist. The driver installs reciprocal policies directly in the disposable databases. It schedules the first checks and pulls separately so every sender has a valid canary before publication. Subsequent waves run the production synchronizer. Only the next poll time and loopback destination are supplied by the harness. Signed requests, TLS verification, Redis replay protection, capacity accounting and the 12-second transport timeout stay active.
- A TCP relay carries A's requests to B. During an outage it accepts the connection and discards the TLS handshake. Other routes still use their original local ports. A must retrieve a new listing from C, and B must retrieve one from A, before A's check of B times out. The driver checks the bytes, source link, category and pending moderation status of every import. C only exports.
- The healthy runs schedule A's two bulk downloads in sequence because each can reserve the full shared input budget. The outage happens during a canary check, before that reservation. This experiment does not simulate a stalled object download or a withdrawn warrant canary. A brief loss of connectivity with an unexpired canary permits catch-up. A quarantine requires manual clearance.

## Compare the local HTTP generators

Run `bash tests/federation/lab.sh --partition --load --local-trace` on an idle host with the same prerequisites as the full load test. This uses the loopback-only `announce-timing` tracker. No SSH hosts are needed. It alternates one Node process serving all three sites with one process per site. The coordinator waits for all generators to warm their connections and sets a common start time. Each configuration runs the same eight windows, including four outages and four recoveries. The driver order reverses between repetitions of a given network and recovery condition. Across both configurations the test checks 115,200 announcements and 64 pending listings on each successor.

Look in `e2e-results/federation/http-local/run-*/`. Compare the two `layout` values separately for each site and route. The client and Rust comparisons both enforce the existing p95 and p99 limits, including control spread. The ordinary `--load` run still uses the production tracker and remains the release check.

In each `http-*.json`, `traffic.phases` splits each elapsed request into Rust handler time, the remaining time until the client sees the headers, and body consumption and validation. The remainder includes client scheduling, transport, queueing and work outside the timed handler. It cannot identify any one of these causes by itself. `slowest.handlerShare` divides the total handler time by the total client time for the slowest 1% of requests in that window. Pair timestamps by request index before computing distributions. Scheduling lag before dispatch is reported separately. `traffic.reads` checks the database journal and lookup counts for the same window.

## Interpreting the report

Every run creates a unique directory under `e2e-results/federation/partition/`. Compare the SHA-256 of `manifest.json` before comparing measurements. Tests pin both corpus versions. The independent inputs are small synthetic private torrents. This workload measures catalogue isolation, not succession or file replication.

Each eight-second window schedules 200 local Rust announces, 200 indexed SQL reads and 40 authenticated HTTPS torrent downloads. Each response is checked. A failed operation fails the run. The web download includes the local account's personalized announce URL. No URL or account secret is recorded in the results.

- `wave-*.json` records client timings in milliseconds, scheduling lag, process RSS in KiB and the size of A's catalogue. RSS is sampled after each phase. It excludes PostgreSQL and Redis.
- `report.json` appears after the final catch-up check. It includes per-window and pooled nearest-rank percentiles. The route times are measured from the start of the wave, including scheduling delays. Recovery measures a forced sync and verification once connectivity returns. It excludes the normal scheduler wait.
- A short run has only 40 web requests per phase. Its web p99 is the slowest request. Use the full run for a local baseline. This is a functional exercise on loopback, not a production latency threshold.

The launcher stops its own processes and disposable services on completion. Keep raw results in the ignored directory.

## HTTP announces during recovery

With the same prerequisites, run these separately from other load tests.

```sh
bash tests/federation/lab.sh --partition --load --quick
bash tests/federation/lab.sh --partition --load
```

In this variant A, B and C each run the standard release Rust tracker and Nuxt on loopback. A separate Node process warms up a seeder and a downloader on each of 32 private local torrents per site. It then schedules eight seconds of compact HTTP announces at fixed arrival times. All three sites double their rate in the first second, including control windows. Every timed reply must return the expected interval, local counts and exact compact seeder endpoint. A failed request fails the test. The private credentials travel to the generator over a pipe.

| Site | First second | Each subsequent second | Timed requests per window |
|---|---:|---:|---:|
| A | 1,000 | 500 | 4,500 |
| B | 200 | 100 | 900 |
| C | 400 | 200 | 1,800 |

These are repeated announces on warmed sessions. The offered rates correspond to the average renewals of 300,000, 60,000 and 120,000 peers at a 600-second interval. The test only holds 64 local peers per tracker. It measures the HTTP path with catalogue synchronization and excludes web downloads, separate SQL probes, remote peer discovery and media transfers.

### What overlaps

For a queue test, run `bash tests/federation/lab.sh --partition --load --quick --pressure`. During the fourth recovery batch B and C each reserve their available output allowance. The first manual delivery must defer without charging any bytes. The driver checks the queue, releases the competing reservation at zero cost and retries after the requested second. Check `recovery.batches[3].sent[].pressure` in the two recovery windows. This tests shared capacity enforcement and queue drainage during HTTP traffic. The competing reservations simulate occupied capacity and generate no network payload. The short run does not qualify latency.

Each window publishes one new listing per site during the HTTP workload. Odd windows interrupt A's outbound connection to B. The first four windows run without recovery, with recovery, with recovery and without recovery. The full test repeats those network conditions with the recovery assignments reversed.

A separate synthetic origin gives B and C signed mandates over distinct copies in a separate category. Both custodians record its closure in quarantine. The driver backdates the mandates and incident declarations by just over an hour during setup, checks that early approval fails, then restores its real clock before measurements. A temporary outage of A never authorizes recovery.

B and C share their real database and transfer budget between catalogue and recovery work. Each recovery window requires both approvals. Each second the custodians send one encrypted package to D and one to E, alternating recipients. The driver invokes the manual succession functions directly and checks exact metadata, provenance, pending moderation, empty account tables, queue drainage and byte accounting across the five active databases. It checks that delivery finishes inside the HTTP window. The manual path has no external transport. All six databases share one disposable PostgreSQL server.

### Reading the results

Inspect the new directory in `e2e-results/federation/http-load/`. The manifest identifies the catalogue publications. Each `http-*.json` records client timings and scheduling delays in milliseconds, recovery completion times, envelope sizes and byte totals. `wave-*.json` includes route and resource measurements. The primary announce series is site A. See `siteStats` for all three sites, the initial burst and the steady period.

In `report.json`, `comparison` pools the raw samples separately for each site and network condition. The baseline uses the same synchronization without recovery. A full run exits with status 1 when the recovery increase or the spread between control windows exceeds 5% at p95 or 10% at p99. Spread is the higher control percentile divided by the lower, minus one. The four-window smoke test reports the changes but cannot measure control spread. Its exit status checks functionality only. A passing run on a shared development machine cannot establish production capacity.

### Separating the burst from recovery

Run `bash tests/federation/lab.sh --partition --load --timing` on an idle host. Allow about six minutes. This experiment extends every window to ten seconds so all eight deliveries per recipient fit even when recovery starts two seconds later. Each window offers 5,500, 1,100 and 2,200 announces to A, B and C respectively. Publication always starts in the first second.

| Double rate during | Start approvals at | Comparison |
|---|---|---|
| 0–1 s | Never | Control for both early bursts |
| 2–3 s | Never | Control for the later burst |
| 0–1 s | 0 s | Both events at startup |
| 2–3 s | 0 s | Move the burst alone |
| 0–1 s | 2 s | Move recovery alone |

Each network state runs all five schedules and repeats them in reverse order. The 20 windows include 12 recoveries. Each recipient finishes with 96 pending listings, within the moderation queue limit of 100. All transfers use the same path and budgets as the eight-second test.

Inspect `e2e-results/federation/http-timing/run-*/report.json`. Each of the 18 comparisons matches the site, link state and burst time. The same full-window thresholds apply. Two recovery schedules share their early-burst controls, so their results are correlated. Compare durations only within this experiment.

- `comparison[].bySecond` groups samples by scheduled arrival time relative to the start signal. Each entry gives the latency and generator lag for controls and recovery, in milliseconds. Use these small samples for diagnosis only.
- In `http-*.json`, subtract `traffic.start` from `publishing`, `recovery.started`, `recovery.approved` and each `recovery.batches[].at` to locate publication, approval start, approval completion and completed deliveries in milliseconds. A control has a null recovery.
- A late burst still coincides with a regular delivery. Moving recovery shifts approval and the first delivery together. A change at that time alone cannot identify which operation caused it.

### Running the generators on two separate hosts

Use two trusted Linux SSH aliases with noninteractive access, synchronized clocks and Unix socket forwarding enabled. The first host needs Node 26 and runs A and C’s clients. The second runs B’s client and needs Docker with `node:26-alpine` already cached. Both need `timeout` and `stat`. Only use hosts you control. The SSH clients transport synthetic downloader keys on stdin. The seeder keys, databases, three loopback trackers and Nuxt instances remain on the coordinator.

```sh
bash tests/federation/lab.sh --partition --load --generators first-alias second-alias
```

The launcher bundles the client locally with esbuild. Each SSH connection forwards private Unix sockets to the disposable announce listeners. It checks socket permissions (0600) before sending requests. The second client runs in a read-only container without a network interface to the host, with only its socket mounted. The shell unlinks the sockets on exit. A 45-second timeout bounds each remote invocation. If startup fails, check alias permissions, socket forwarding, clock alignment and the cached image.

This variant builds the release tracker in `tracker/target/announce-lab/` with the `announce-timing` feature. That build requires loopback listeners. Only applied announces receive the diagnostic header. The normal build omits the header and both clock reads.

Each route state has two recovery windows, each bracketed by two controls. The 12 ten-second windows offer 105,600 announces. The initial burst is fixed and approvals start two seconds later. Each site must receive requests before and after the entire recovery. Generator wall clocks schedule a common start. Handler durations and client round trips each use their own monotonic clock.

Each generator uses an HTTP keep-alive pool limited to 96 connections per site. A transport stall can queue work inside the client. The offered schedule still runs independently, with no retries. Time from dispatch to socket assignment appears in `traffic.sites[].socketWaitMs` and counts toward the three-second deadline and client latency. Assignment can precede connection establishment. Compare client timings only across runs with the same connection policy.

Inspect `e2e-results/federation/http-vps/run-*/report.json` and the matching `http-*.json` files.

- `comparison` measures client latency in milliseconds through the SSH transport. It includes local scheduling after dispatch, connection waits, transit and response decoding. `handlerComparisonUs` measures time in microseconds from the start of the Rust handler through response construction. It excludes socket reads, framework extraction, queueing before the handler, header instrumentation and writes. The lag field is always client scheduling delay in milliseconds. Both series apply the existing regression and control-spread limits.
- `traffic.sites` preserves corresponding samples in scheduled order. Handler arrival times are Unix microseconds on the coordinator. `traffic.periods` groups handler durations by actual arrival second on that machine. `outside` counts early and late arrivals included in the full comparison. Compare arrival bins with the scheduled bins to detect changes in pacing.
- Compare the two durations for the **same request**. Subtracting separate p99 values cannot recover network latency. A high round trip with a short handler still leaves all other stages of the path unresolved. The clients share one SSH connection for A and C. Host or tunnel contention can affect both.

### Run the trackers on a third SSH host

Use three distinct, trusted Linux hosts and the coordinator. Keep the tracker host synchronized to the coordinator. Check that the SSH aliases resolve to separate machines and allow private Unix socket forwarding. Verify available memory and CPU load first. Run this exercise separately from other load tests.

| Machine | Role and prerequisites |
|---|---|
| Coordinator | Nuxt, disposable PostgreSQL and Redis, catalogue transfers, SSH forwarding and the local Docker image `rust:1.100-alpine`. Rustup downloads the x86-64 musl target and Cargo builds the locked dependencies. |
| First alias | Node 26 on Linux for A and C, as in the two-host exercise. |
| Second alias | Linux with Docker for B, 256 MiB and one CPU available. |
| Third alias | Linux x86-64 with Docker, logical CPUs 2, 3 and 4 available, 384 MiB per tracker, GNU coreutils and executable bind mounts from `/tmp`. |

Cache the following image on the second and third hosts before the run. The runner uses `--pull=never` on all hosts.

```sh
docker pull node@sha256:5f34ae846dc28d3666d2929d94301a3cf79ca946c36f467525ee869dfb171e33
```

From the coordinator run

```sh
bash tests/federation/lab.sh --partition --load --generators first-alias second-alias --trackers third-alias
```

The third host checks the binary digest before launching each tracker. Each container runs one tracker and a Node relay on a single logical CPU with a read-only root filesystem, a private socket directory and no external network interface. Port forwarding goes through the coordinator. The only database credentials sent to the third host belong to the disposable lab. Temporary socket paths and binaries are removed at shutdown. CPU affinity does not reserve a physical core. The operating system, SSH and other workloads can still affect results.

Before each window, the coordinator estimates each generator's clock offset from the fastest of five SSH round trips. It rejects inconsistent readings and a best round trip of 500 ms or more. The adjustment affects only scheduling. It leaves the host clocks, measured durations and tracker timestamps unchanged. Check `traffic.generators[].clock` for the offset and round trip in milliseconds. One-way delay asymmetry limits precision. The actual tracker arrivals must bracket each recovery.

Inspect `e2e-results/federation/http-split/run-*/report.json` and the matching `http-*.json` files. The 12-window comparison and thresholds are the same as for the two generators. The report records the binary digest, pinned image and CPU assignments in `split`. The host CPU and `sshA` through `sshC` memory figures describe the coordinator and its tunnels. Client times include both SSH hops, socket waits and relays. The tracker can also wait for remote database calls. Check the per-request reads and the paired handler time before drawing conclusions about the tracker.

During an outage, both generators acknowledge all responses before transferring the sample arrays. The coordinator waits for those acknowledgements, any reconstruction and the healthy routes. It then verifies that the blocked request is still in flight and its publication is absent. In each interrupted window, compare `traffic.completedAt` and `verifiedAt` with `traffic.start` on the coordinator clock. Report transfer and container shutdown can finish after the outage. Every sample and the final link state are still checked.

### Separating lookup waits from settings reloads

The two-generator run also records cache and database activity. For a second schedule, run

```sh
bash tests/federation/lab.sh --partition --load --generators first-alias second-alias --shift
```

The optional pause adds seven seconds before the seventh window, after the normal wait between windows. This changes when traffic meets the current 30-second cache lifetime and settings timer. The pause leaves both timers and the withdrawal checks unchanged. Use the actual timestamps because warmup, SSH startup and scheduler delays vary. The second half repeats the same six windows.

Each `http-*.json` includes two views of the observations.

- `traffic.sites[].reads[i]` corresponds to `handlerUs[i]` and `latency[i]`. The first three entries are cumulative lookup times in **nanoseconds** for the user, torrent and completed-download history. The last two entries are bit masks for lookups attempted and loaders executed, respectively. Bits 1, 2 and 4 indicate user, torrent and history. An attempted lookup without a loader may be a cache hit or a wait for a concurrent loader. Lookup time includes queueing and waiting for the result.
- `traffic.reads[]` holds the summaries for each site. Each cache has a count of elected loaders, wait percentiles in microseconds, SQL batch and key counts, and database call percentiles in microseconds. The call includes pool acquisition, statement preparation and query execution. A shared batch contributes once to the database series even if several handlers waited on it. Do not add these times to the handler duration.
- `traffic.reads[].events` includes all completed batches and settings reloads since the last collection, including warmup and time between windows. Each event contains the kind, Unix start in microseconds, duration in nanoseconds, number of keys and completion flag. Settings events have zero keys. The summary includes events overlapping the measured requests, from the first arrival to the last handler completion. An overlap with a settings reload alone does not establish a dependency.

Only the timing build adds these fields and the authenticated loopback endpoint `POST /internal/lab/reads`. The coordinator drains a bounded journal after the timed requests. It verifies rejection without credentials, rejects dropped or unfinished events and checks the SQL key totals against the loaders by kind. The synthetic workload has no competing lookups during the measured interval. No key values, SQL strings or member identifiers are collected.

### Grouped and staggered torrent warmup

Use the same two generators and prerequisites. This option is separate from `--shift`.

```sh
bash tests/federation/lab.sh --partition --load --generators first-alias second-alias --warmup
```

Allow about six minutes. This experiment runs eight windows on the same three trackers. Each window has 8,800 scheduled announces, catalogue synchronization and two recoveries starting two seconds into the traffic. Healthy links alternate with a one-way A to B outage. For each link state the order is grouped, staggered, staggered, grouped. Both successors should have 64 pending listings at the end.

Before each window the coordinator publishes the regular torrent-cache invalidation to the disposable Redis instance. It verifies that the local seeder loads every key. This only happens during preparation. The 30-second lifetime, withdrawal rules, actual traffic schedule and generator connection limits stay the same.

| Schedule | Seeder requests per site | Expected expiry relative to timed traffic |
|---|---|---|
| Grouped | All 32 at 3.1 s | Around 5.1 s |
| Staggered | One every 200 ms from 0 to 6.2 s | From 2 to 8.2 s |

Both schedules have the same mean fill time. Traffic starts at 28 seconds. Preparation overlaps the catalogue cooldown so that the next successful check after an outage can occur within the 90-second canary window. The driver checks the cooldown, actual initial times, 32 SQL keys and one subsequent load per torrent in every window. The measured age runs from the first seeder handler entry to the downloader handler entry that triggered the next load. Cache insertion happens after the initial entry. A reload also waits for the next announce on that torrent.

Read `traffic.prefill` in each `e2e-results/federation/http-warmup/run-*/http-*.json`. The peaks count keys by SQL batch start in sliding half-open intervals of 100 ms and one second. Check the batch count too, because smoothing a peak can create more individual queries. Compare waits for the 32 loading requests separately from the percentiles for all requests. A site with fewer than 3,200 requests may have enough loads to dominate its p99.

In this mode only, `report.json` compares the two warmup schedules. The existing `baseline` fields represent grouped warmup and the `recovery` fields represent staggered warmup. Both groups have simultaneous recovery. The same client and Rust latency thresholds and grouped control-spread checks apply. No production cache policy is changed.

### Four batches of eight

Replace `--warmup` with `--batches` to test an intermediate schedule. Each group of eight torrents starts at the mean of its eight staggered offsets, at 0.7, 2.3, 3.9 and 5.5 seconds. Each route state runs grouped, batched, staggered, staggered, batched and grouped. The 12 windows offer 105,600 announces and leave 96 pending listings on each successor. Allow about nine minutes.

In `e2e-results/federation/http-batches/run-*/report.json`, `comparison` and `handlerComparisonUs` compare four batches against grouped starts. The `staggered.client` and `staggered.handler` arrays compare individual starts against those same controls. Both comparisons count towards the exit status. Check the actual schedule in `warmupPlan` before pooling samples.

### One host, one clock, one difference at a time

The previous exercises mix the generator, SSH, the relays and remote databases. This one keeps the tracker, its databases and the generator on a single Linux host, and changes only the path between them. There is no catalogue traffic.

```sh
bash tests/federation/lab.sh --paths host-alias routes
```

It reuses the x86-64 build left by the `--trackers` exercise, so run that one first. The host needs Docker, five logical CPUs and the images `postgres:17-alpine`, `redis:7-alpine` and the pinned Node image above, already pulled. CPU 2 runs the trackers, 3 the databases and relays, 4 the generator. The containers share one private network namespace without any external interface. They and the private `/tmp` directory are removed at the end, on disconnect, or after 15 minutes.

| Plan | Compares |
|---|---|
| `routes` | Direct TCP, the Node relay, then the relay reached through two SSH connections by way of the coordinator |
| `caps` | 32, 96 and 256 generator connections over the SSH route |
| `reads` | Databases beside the tracker or on the coordinator, with and without all 32 torrents leaving the cache at second 3 |
| `population` | The same loss of the cache with 2,000 torrents |

Each window offers 500 announces per second for eight seconds, with a doubled first second. The conditions run forwards then backwards, twice by default. A last argument from 1 to 4 changes the number of rounds. One extra window per route warms the generator up. It is saved as `warmup` and left out of the comparison.

Every announce has seven durations in milliseconds, in this order in `window-*.json`: scheduling lag, wait for a client connection, path to the handler, handler, cache lookups inside the handler, path back, and total. The eighth column is the loader mask. A single clock covers both ends, so the paths before and after the handler are measured rather than inferred. `negativeMs` in `report.json` shows the clock alignment error. `slowestShare` splits the slowest percent of announces between the phases.

The printed `NOISY` label applies the usual limits, 5 % at p95 and 10 % at p99, to the spread of the control windows. Do not use differences from a noisy control as a performance verdict.
