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

Inspect `e2e-results/federation/http-vps/run-*/report.json` and the matching `http-*.json` files.

- `comparison` measures client latency in milliseconds through the SSH transport. It includes local scheduling after dispatch, connection waits, transit and response decoding. `handlerComparisonUs` measures time in microseconds from the start of the Rust handler through response construction. It excludes socket reads, framework extraction, queueing before the handler, header instrumentation and writes. The lag field is always client scheduling delay in milliseconds. Both series apply the existing regression and control-spread limits.
- `traffic.sites` preserves corresponding samples in scheduled order. Handler arrival times are Unix microseconds on the coordinator. `traffic.periods` groups handler durations by actual arrival second on that machine. `outside` counts early and late arrivals included in the full comparison. Compare arrival bins with the scheduled bins to detect changes in pacing.
- Compare the two durations for the **same request**. Subtracting separate p99 values cannot recover network latency. A high round trip with a short handler still leaves all other stages of the path unresolved. The clients share one SSH connection for A and C. Host or tunnel contention can affect both.
