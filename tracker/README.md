# trackarr-tracker

The BitTorrent tracker of Trackarr: a standalone Rust service (binary `trackarr-tracker`, Docker image `trackarr-tracker`, ~6 MB) that handles announces and scrapes for the Nuxt web app. It shares the app's PostgreSQL and Redis.

- **Announce / scrape** on `TRACKER_HTTP_PORT` (8080), HTTP only. UDP and WebSocket trackers are not provided.
- **Private API** on `TRACKER_INTERNAL_PORT` (8090), never exposed by the reverse proxy.

## Rules

Same rules as the former Node tracker:

- Passkey required; banned accounts, accounts held by the multi-account guard (`ip_hold`) and accounts awaiting payment (`payment_pending`) are rejected
- Pending torrents only for the uploader and staff
- Minimum ratio enforced, except for the uploader, global freeleech, a freeleech token the member spent on the torrent, or a proven snatch (`left=0`). Ratio checks include credit not yet flushed to the database.
- Credited upload/download capped by elapsed time × `TRACKER_MAX_RATE_MIBPS`; no upload credited when there is no other leecher (see the [Anti-Cheat guide](https://florianjs.github.io/trackarr/guide/anti-cheat))
- Duplicate announces within 2 s ignored
- Bonus points and Hit & Run seed time, accrued once per user and torrent whatever the number of peers
- A snatch (completed count, HnR entry) is recorded when a peer the tracker knew with data left reports `left=0`, once per user and torrent. `event=completed` alone is not enough
- Scrape restricted: passkey required, 1–100 info hashes, approved torrents only

## Architecture

| Concern | How |
| --- | --- |
| Swarms (peer lists) | In memory. Nothing is stored per peer in Redis. |
| Counters for the site | Published to Redis every `TRACKER_STATS_INTERVAL` seconds (see [Redis keys](#redis-keys)) |
| Credit, bonus points, HnR seed time | Batched writes to PostgreSQL every `TRACKER_FLUSH_INTERVAL` seconds, and on graceful stop |
| Users, torrents, settings | Read from PostgreSQL, cached 30 s (`TRACKER_CACHE_CAPACITY` entries per cache). Torrents without an uploader are evicted after lookup so withdrawals work even without Redis |
| Cache invalidation | The app publishes on the Redis channel `<REDIS_KEY_PREFIX>tracker:invalidate`: `users`, `torrents`, `torrent:<hash>`, `settings` |

Docker Compose sets `stop_grace_period: 30s` so the last batch is written on shutdown.

### Peer discovery lab

The tracker starts with discovery off. Only synthetic tests can populate the in-process indexes. The default binary has no address exchange route or production switch. The current consent pilot grants no permission to share addresses.

The local swarm decides access, ownership, counts and accounting. After accounting, an eligible compact response can fill unused slots with endpoints from one direct link, group, pair of canary epochs and exact info hash. [BEP 3](https://www.bittorrent.org/beps/bep_0003.html) dictionaries stay local because the samples have no client ID. [BEP 23](https://www.bittorrent.org/beps/bep_0023.html) compact addresses need only an IP and port.

- Separate tables for local grants and imported endpoints use 64 shards. Each table allows 64 entries per shard, including at most 32 per link, 16 per group within a link and 8 per info hash. The fixed storage budget for both indexes together is 2 MiB. Full shards refuse new entries.
- Leases expire within 30 seconds. Reads check expiry independently of housekeeping. A stop removes the session grant. If the bucket is busy, the next access discards its local grants. An authority invalidation clears both indexes. Restart requires fresh permission and another accepted announce.
- No sample enters the swarm, the ledger, the diagnostics or the snapshot. The observer under the swarm lock may only try the cache without waiting. Selection rechecks the grant after accounting.

From the repository root, run `cargo test --manifest-path tracker/Cargo.toml --locked --offline`. To measure warm synthetic announces separately, append `--release warm_announce -- --ignored --nocapture`. The benchmark excludes HTTP and cold lookups.

Use `bash tests/federation/v1/run.sh --peers` for the cross-process exercise. The script builds the optional `peer-lab` feature, creates disposable databases and uses three independent Rust processes. The extra listener requires a dedicated bearer token, test mode, loopback-only listeners and snapshots disabled. It accepts a single synthetic session for each direct agreement and hash. Only endpoints from the test range `198.51.100.1–254` can cross the bridge. The normal diagnostics still return hashed addresses.

A first compact leecher request with no seeder can ask for one early renewal after five seconds. The controller checks interest separately and uses the existing pinned HTTPS client with a dedicated message format and proof domain. A matching source offers one local seeder. The peer does not contribute to local totals. A stop invalidates the grant, a withdrawal can close its counterpart by temporary reference, and a lost notification cannot renew the original lease. The lab maps the exact synthetic endpoint to a test listener on loopback and transfers a single private piece in each of two scenarios. It never dials the supplied endpoint.

The lab exposes two additional gauges on the internal metrics listener. `trackarr_tracker_peer_lab_remote_samples` counts unexpired entries, including possible repeat observations of the same endpoint across different torrents. `trackarr_tracker_peer_lab_latest_sample_timestamp_seconds` estimates the most recent admission time in Unix seconds, or zero when empty. A busy cache can omit both gauges for a scrape. Local seeder and leecher totals and BitTorrent scrape results exclude samples. See the [client test](../doc/guide/federation-lab.md#test-two-bittorrent-clients).

In the lab build, `trackarr_tracker_peer_lab_*` counters measure possible upload credit gaps. Local roles and accounting remain authoritative. See [the decision and the limitations of these counters](../doc/guide/anti-cheat.md#partner-transfers-and-ratios).

### Restart and failover

Swarms live in memory. Each torrent stores seeders and leechers separately. A list of up to 48 peers uses a compact array. Larger lists get a hash index for fast lookup and return to an array at 24 or fewer peers during expiry. This avoids switching back and forth when a swarm fluctuates around the threshold. Random selection uses the same window in both layouts.

A graceful stop streams the peers and credit baselines to `TRACKER_SNAPSHOT_PATH`. Startup consumes the snapshot once, builds private tables as it reads and installs them only after a complete decode. A recent snapshot skips warm-up. Leave enough disk space for the file and test that shutdown finishes within the grace period.

After a crash, failover or first start, clients repopulate the swarms.

- By default both groups announce every 600 seconds. To reduce TLS handshakes, set `TRACKER_SEED_INTERVAL=1800` for seeders only. Clients reporting bytes left or omitting that field still receive `TRACKER_INTERVAL`. Longer intervals delay credit and the discovery of disconnected peers. Keep intervals below one hour to stay within the seed credit window.
- Each peer expires after its last role's interval plus ten minutes, with a minimum lifetime of thirty minutes. Restart filtering, periodic expiry and credit checks use the same rule.
- During warm-up (longest interval plus 60 seconds by default) the tracker publishes nothing. The website hides counters older than thirty minutes, so at long intervals there can be a gap before publishing resumes.
- The first announce of each peer only sets a baseline. Upload/download transferred between the last announce before and the first one after is **not credited** (up to one interval per peer).
- A download that finishes before its peer announced again records no snatch (no HnR entry, no completed count): the tracker never saw it leeching.
- A passive HA node (receiving no announces) publishes nothing.

The snapshot holds raw peer IPs, like the tracker's memory: keep it on a local volume.

## Configuration

### Tracker

| Variable | Description | Default |
| --- | --- | --- |
| `TRACKER_LOOPBACK_ONLY` | Bind both listeners to 127.0.0.1 for isolated local tests | `false` |
| `TRACKER_HTTP_PORT` | Announce/scrape port | `8080` |
| `TRACKER_INTERNAL_PORT` | Private API port | `8090` |
| `TRACKER_INTERNAL_TOKEN` | Bearer token for `/internal/*` (`_FILE` supported). Unset: `/internal/*` returns 404 | — |
| `TRACKER_TRUST_PROXY` | Reverse proxies in front that append to `X-Forwarded-For`: `false`, `true` (one, e.g. Caddy) or a count. The client is taken that many entries from the right. Never enable on a port clients reach directly | `false` |
| `TRACKER_INTERVAL` | Base announce interval in seconds | `600` |
| `TRACKER_SEED_INTERVAL` | Interval for peers reporting zero bytes left | `TRACKER_INTERVAL` |
| `TRACKER_MAX_RATE_MIBPS` | Credit ceiling per peer (MiB/s) | `100` |
| `TRACKER_FLUSH_INTERVAL` | Seconds between credit writes to PostgreSQL | `5` |
| `TRACKER_STATS_INTERVAL` | Seconds between counter publications to Redis | `60` |
| `TRACKER_WARMUP` | Seconds after start before publishing | longest interval + 60 |
| `TRACKER_CACHE_CAPACITY` | Entries per lookup cache (users, torrents) | `500000` |
| `TRACKER_SNAPSHOT_PATH` | Swarm snapshot written on stop, loaded on start. Unset: disabled | `/data/swarms.bin` in the image |
| `TRACKER_MAX_PEERS_PER_USER` | Peers one user may have in one swarm (several clients or machines); more are refused | `3` |
| `TRACKER_MAX_FAILURES_PER_MINUTE` | Failed lookups (invalid passkey, unknown torrent) per client before it is refused without database access for the rest of the minute; IPv6 grouped by /64 | `120` |
| `TRACKER_ALLOWED_CLIENTS` | Comma-separated ASCII `peer_id` prefixes allowed on `/announce` (e.g. `-qB4,-TR4`). `stopped` announces are always accepted so restored peers can withdraw. Unset: allow all | — |
| `TRACKER_ALLOWED_USER_AGENTS` | Comma-separated case-insensitive `User-Agent` prefixes allowed on `/announce` (e.g. `qBittorrent/,Transmission/`). `stopped` announces are always accepted so restored peers can withdraw. Unset: allow all | — |
| `TRACKER_HEADER_TIMEOUT_SECS` | Time a client gets to send request headers | `10` |
| `TRACKER_MAX_CONNECTIONS` | Simultaneous connections per listener; extra ones are closed | `10000` |
| `DB_POOL_WAIT_MS` | Longest wait for a database connection before the request fails | `2000` |
| `TRACKER_DEBUG` | `true` enables the tracker's own debug logs | `false` |
| `RUST_LOG` | Log filter, overrides `TRACKER_DEBUG`. Driver debug logs print query parameters (passkeys): avoid in production | — |

### Shared with the app

| Variable | Description | Default |
| --- | --- | --- |
| `DATABASE_URL` | PostgreSQL URL; multiple hosts and `target_session_attrs=primary` supported | `postgres://tracker:tracker@localhost:5432/trackarr` |
| `DB_POOL_MAX` | Connection pool size | `16` |
| `DB_CONNECT_TIMEOUT` | Connect timeout (seconds) | `10` |
| `DB_KEEP_ALIVE` | TCP keepalive idle time (seconds) | `60` |
| `DB_SSL` | `true` is refused (not supported yet) | — |
| `REDIS_URL` | Redis URL. TLS (`rediss://`, `REDIS_TLS=true`) is refused (not supported yet) | `redis://localhost:6379` |
| `REDIS_PASSWORD` | Redis password (`_FILE` supported) | — |
| `REDIS_SENTINELS` | Sentinel hosts (`host:port,host:port`) | — |
| `REDIS_SENTINEL_NAME` | Sentinel master name | `mymaster` |
| `REDIS_SENTINEL_PASSWORD` | Sentinel password (`_FILE` supported) | — |
| `REDIS_COMMAND_TIMEOUT_MS` | Redis command timeout | `5000` |
| `REDIS_KEY_PREFIX` | Prefix of every Redis key and channel | `ot:` |
| `IP_HASH_SECRET` | Secret for hashing peer IPs (`_FILE` supported). With `NODE_ENV=production`: required, ≥ 32 characters. Otherwise a random per-process secret is used when unset | — |

The web app needs `TRACKER_INTERNAL_URL` (default `http://localhost:8090`, `http://tracker:8090` in Docker Compose) and the same `TRACKER_INTERNAL_TOKEN`.

## Private API

| Endpoint | Auth | Description |
| --- | --- | --- |
| `GET /health` | none | Liveness (`ok`) |
| `GET /metrics` | none | Prometheus-format metrics (aggregates only), for your own Prometheus-compatible tooling: nothing in the stack scrapes it |
| `GET /internal/status` | `Authorization: Bearer $TRACKER_INTERNAL_TOKEN` | Uptime, announces, swarms, seeders, leechers, pending accounting, published |
| `GET /internal/swarms/{hash}` | `Authorization: Bearer $TRACKER_INTERNAL_TOKEN` | Peers of a swarm (hashed IPs only) |

Abuse counters in `/metrics`: `trackarr_tracker_rejected_total{reason="invalid_passkey|unknown_torrent|too_many_peers|blocked_client"}` and `trackarr_tracker_blocked_clients` (clients currently refused).

### Monitoring database pressure

Cache misses for users, torrents and download history each have their own bounded queue. A worker sends the first read immediately and groups up to 128 waiting keys on the next read. Each queue holds up to 2,048 requests. A read has a five-second deadline. A failed statement fails the whole batch. A slow statement can also exhaust the deadlines of callers waiting behind it. Errors never enter the cache as successful results.

If a batch times out during a query, the tracker discards the connection so later reads can use a fresh one. PostgreSQL may continue executing the abandoned statement until it finishes or detects the disconnect. Check active statements on the database during an incident. The tracker deadline alone does not bound server execution time.

The private `/metrics` endpoint exposes `trackarr_tracker_lookup_` metrics by `kind` (user, torrent or snatch). Divide the increase of `keys_total` by the increase of `batches_total` for the mean batch size. Watch `busy_microseconds_total`, `queued`, `failed_batches_total` and `rejected_total`. A growing queue and a worker busy almost the entire minute indicate read pressure. Check `trackarr_tracker_pending_accounting` separately. If it keeps growing across several flush intervals, inspect the database write times and tracker errors.

## Redis keys

All keys are prefixed with `REDIS_KEY_PREFIX` (default `ot:`).

| Key | Type | Content |
| --- | --- | --- |
| `tracker:swarms` | hash | info hash → `seeders:leechers` |
| `tracker:user_activity` | hash | user id → `seeding:leeching` |
| `tracker:stats` | hash | `torrents`, `peers`, `seeders`, `leechers`, `seededTorrents`, `uniquePeers`, `uniqueSeeders`, `updatedAt` |
| `stats:<hash>` | hash | field `completed` |
| `tracker:invalidate` | pub/sub channel | Cache invalidation from the app |
| `tracker:abuse_events` | list (last 1000) | Abuse for admin alerts, drained by the app every minute: `blocked_client` (failed-lookup budget exceeded), `impossible_upload` (upload claimed beyond `TRACKER_MAX_RATE_MIBPS` × elapsed time: possible ratio cheat), `oversized_upload` (upload credited in one announce beyond torrent size × (other leechers + 1)). Their `ip` field is the hashed address, never the raw one |

## Development

Requires Rust 1.95+.

```bash
cd tracker
DATABASE_URL=postgres://tracker:tracker@localhost:5432/trackarr \
REDIS_URL=redis://localhost:6379 REDIS_PASSWORD=... \
TRACKER_INTERNAL_TOKEN=dev-internal-token \
cargo run
```

Give the web app the same `TRACKER_INTERNAL_TOKEN`. With `docker compose up -d` the tracker runs in its own container on `:8080` (both sides use `dev-internal-token` by default).

```bash
cargo test                                  # Unit tests
cargo clippy --all-targets -- -D warnings   # Lint
cargo fmt --check                           # Formatting

# Docker image (from the repository root)
docker build -t trackarr-tracker tracker
```
