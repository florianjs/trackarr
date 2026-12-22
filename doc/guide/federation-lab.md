# Federation rehearsals and tests

These exercises are for operators testing a deployment in isolation. For a first connection, follow [Pair two sites](./federation.md#pair-two-sites). See [partner operations](./federation-operations.md) for the live controls.

## Rehearse a complete handover

Use a fresh build of Trackarr, Docker with local images `postgres:17-alpine` and `redis:7-alpine`, OpenSSL, and the locked Rust dependencies in the Cargo cache. Run the following from the repository root.

```sh
npm run build
bash tests/federation/v1/run.sh
```

The exercise creates private synthetic torrents and a comparison manifest before uploading anything. It starts A, B and C in separate disposable clusters. A signs two mandates, checks both custodians and exits. Its database is destroyed before D and E are provisioned. The harness records closure separately at both custodians, checks that early approval fails, then advances the test clock by one hour and one second. Real deployments must observe the full waiting period.

Both recipients check a reduced selection before completing the handover. E finishes while D receives a truncated file. The harness retries D, compares every sanitized torrent byte and signed revision with the independent manifest, and checks that moderation, membership and statistics remain local. Two fresh members then download personalized torrents through Nuxt and announce to separate Rust trackers. Results and the comparison manifest are under `e2e-results/federation/v1/local/`. Treat the results as valid only after the command succeeds and all five clusters report release.

### Optional three-host rehearsal

Use three explicitly authorized test hosts. The following command accepts SSH aliases in the order origin, first custodian, second custodian.

```sh
bash tests/federation/v1/run.sh --vps origin-host first-host second-host
```

- The origin uses a private temporary PostgreSQL 17 cluster under `/tmp`. Its SSH user needs access to the binaries in `/usr/lib/postgresql/17/bin`, the pg_trgm extension and Python 3. Use a non-root account.
- Each custodian host needs Docker, Python 3 and capacity for two disposable PostgreSQL containers. The harness uses a pinned PostgreSQL 16 Alpine image, cached after the first pull. B and D share one host, C and E the other. The five sites each have their own database and signing identity.
- SSH must permit loopback forwarding. Nuxt, Rust, Redis and the operator commands run on the control machine. Database requests travel over SSH. Each encrypted handover document makes a separate SSH round trip to its destination. One upload ends halfway through the document. The test only submits complete envelopes for admission.
- Temporary clusters stop when their SSH sessions close or after 20 minutes. Inspect the release messages and `e2e-results/federation/v1/vps/`. Elapsed times exclude the simulated wait. Reported envelope sizes exclude SSH overhead and SQL traffic. The exercise tests private v1 metadata only. Public DNS, production routing, content transfer and sustained throughput require separate tests.

### Rehearse the peer choice policy

Run `bash tests/federation/v1/run.sh --consent` for three disposable local databases. To exercise the same policy with the three test hosts above, run `bash tests/federation/v1/run.sh --consent --vps first-host second-host third-host`. The first host uses native PostgreSQL 17 and the other two use Docker. This variant needs no Rust build or Redis.

The controller introduces the third site after the initial agreement and verifies that the existing member does not join it. It compares authenticated catalogue request and response bodies before and after the choices. It then tests withdrawal, expiry, passkey rotation and account restrictions. Finally the first canary is removed and the other link must remain active. This experiment runs the policy functions directly against the three databases. It sends no member addresses.

### Test the Rust response path

Peer discovery is disabled on every installation. The Rust unit tests use synthetic addresses in memory. It cannot turn the pilot choice into permission to share a member's address.

Run `cargo test --manifest-path tracker/Cargo.toml --locked --offline` with the Rust dependencies cached. The tests cover local priority, role changes, an occupied cache, withdrawal and a restart. Only compact responses can include synthetic endpoints. The [dictionary format](https://www.bittorrent.org/beps/bep_0023.html) needs a client identifier that the lab deliberately omits. The local tracker remains responsible for counts and ratio credit.

### Rehearse a direct peer lookup

Run `bash tests/federation/v1/run.sh --peers` on a development machine with the locked Rust dependencies, Docker images `postgres:17-alpine` and `redis:7-alpine`, OpenSSL and the project dependencies. The optional `--vps` arguments follow the same order as the three-host rehearsal. Only disposable database services run on those hosts. Three Rust trackers, the test clients and HTTPS endpoints run on loopback.

The exercise grants separate, short-lived test permissions. A compact client on B starts with an empty list. It keeps its original torrent and requests an update five seconds later. B can return one synthetic seeder from A while still reporting zero local seeders. The test checks that B cannot pass this address on to C, even if B and C have a separate agreement. It also checks a stop, consent withdrawal, a blocked revocation and canary quarantine.

The test build accepts synthetic samples only and disables snapshots for this exercise. No peer route is installed on the website. Do not forward the test listener. The normal binary and the current member choice stay independent of this lab. Two minimal clients also exchange a private 16 KiB piece over loopback and verify its hash and bytes. The harness compares the two local ledgers, attempts to submit inflated partner counters, repeats the completion and checks for duplicate records. It tests a downloader on B alone and the same transfer with another downloader present on A. The client harness uses a fixed local mapping for the synthetic address. It never opens a socket to a destination supplied over the network.

### Test two BitTorrent clients

Run `bash tests/federation/v1/run.sh --clients` with the prerequisites above, a cached `node:24-alpine` image and a free Docker subnet at `198.51.100.0/24`. Building the Debian client image requires access to the package repositories on the first run. The script prints both client versions. The three transfers use disposable profiles on internal Docker networks with no published client ports. The gateway forwards tracker requests over standard input and output and adds the test credentials on the host.

Transmission seeds a single private piece to aria2. The harness kills A's tracker and blocks A's partner endpoint. aria2 then seeds another test torrent from B to Transmission on C. A final download stays on B. The harness checks the responding endpoint, local scrape totals and every downloaded byte. It uses three-second announce intervals and disables DHT, peer exchange and local discovery. See the [aria2 options](https://aria2.github.io/manual/en/html/aria2c.html#bittorrent-metalink-options). The timings include starting the receiving container. An existing peer connection can outlive a permission window.

Use `bash tests/federation/clients/load.sh --paired` separately on an idle machine with Node, Cargo and `/usr/bin/time`. Inspect the two runs with discovery disabled before attributing a slowdown to federation. The [load methodology](./server-sizing.md#peer-discovery-lab) describes the controls and limits of the comparison. Both exercises use synthetic data. They grant no member access to partner addresses.

## Local verification

To check local HTTP announces during catalogue synchronization and simultaneous recovery of two successors, build Nuxt and cache the locked Rust dependencies first. With Docker images `postgres:17-alpine` and `redis:7-alpine` available, run `bash tests/federation/lab.sh --partition --load --quick` for a functional check. Omit `--quick` on an idle host for the [repeated latency comparison](./server-sizing.md#http-announces-during-recovery). The exercise uses synthetic accounts and loopback services.

From the repository root with dependencies installed and a local Docker image for `postgres:17-alpine`, run `bash tests/federation/lab.sh`. This checks fresh installation, repeat migrations, rollback, interrupted offers and stale copy handling. It creates three temporary catalogue databases and a fourth database for two competing Node workers. It tests replays, an expired worker, overload and interrupted batch recovery using local exchanges. It does not contact public trackers.

Run `bash tests/federation/lab.sh --capacity` to test competing Node processes against one database. The second part simulates two recipients with the origin offline and one custodian slowing down. It reports synthetic payload sizes and simulated seconds. The optional tracker run also checks local announces and scrapes with all federation slots occupied.

Run `bash tests/federation/lab.sh --succession` for the five-database recovery exercise. It checks strict storage with and without artwork, rejects a signed partial deposit, simulates a lost image, repairs the copy and tests publication and withdrawal. A separate succession exercise blocks connections to A, advances the test clock, splits metadata deliveries between B and C, checks moderation on D and E, then tests manual recovery and signed withdrawals.

For a larger test, run `bash tests/federation/lab.sh --inventory`. It creates two disposable databases, imports 10,000 synthetic listings, stops after 5,100 and resumes in a new Node process. It simulates local moderation and calls the real catalogue services directly, without Internet traffic or the production timer. It samples PostgreSQL transaction state at the exchange boundary and checks that the receiver converges after concurrent changes.

For the optional browser smoke test, build the app and provide OpenSSL with local images `postgres:17-alpine` and `redis:7-alpine`. In a clean checkout, install the browser tools separately. Skip the install commands if your existing `e2e` workspace already has Playwright with its matching Chromium.

```sh
npm install --prefix e2e --no-save --package-lock=false --no-audit @playwright/test@1.65.1
e2e/node_modules/.bin/playwright install chromium
bash tests/federation/lab.sh --browser
```

This tests the administrative session, a UI pairing against a second database without manual keys, an authenticated HTTPS transfer from a real upload, shared request limits on two Nuxt processes, a 2.5-second [Redis pause](https://redis.io/docs/latest/commands/client-pause/) on the disposable container, local preview in French and Arabic on desktop and mobile, access denial for moderators, members and revoked sessions, pause, withdrawal and a restart. The test calls the receiver directly with a loopback-only transport and exercises the server override on the second application. It shuts down the origin before approving and downloading the imported torrent on the receiving site. Container ports are bound to loopback. The lab does not certify public routing, HA failover or production load.

Run `bash tests/federation/lab.sh --tracker` to include the browser checks and two loopback-only Rust trackers. Cargo must have the locked dependencies cached for an offline build. The test checks announce and scrape permissions before approval, after approval and after withdrawal, with and without a reachable Redis server. Reported milliseconds measure the first request after local withdrawal, excluding synchronization time.
