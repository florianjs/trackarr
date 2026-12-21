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
