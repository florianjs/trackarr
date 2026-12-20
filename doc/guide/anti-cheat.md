# Anti-Cheat & Passkey Rotation

Trackarr's standalone Rust tracker (`tracker/`) enforces ratio-cheating bounds, swarm-sanity checks, failed-lookup throttling, an optional client allowlist, and one-click passkey rotation with best-effort tracker cache invalidation.

Because BitTorrent clients self-report `uploaded`, `downloaded`, `left`, `peer_id`, and `User-Agent`, the tracker treats every announce as untrusted input.

## Credit Rules & Anomaly Detection

Implemented in `tracker/src/credit.rs` and enforced on every `/announce`:

| Rule | Behavior | Configuration |
|------|----------|---------------|
| **First announce baseline** | The first announce of a peer session credits `0` upload and `0` download so a client cannot arrive with inflated counters. | Built-in |
| **Counter resets** | Deltas use saturating subtraction: if a client lowers its cumulative counters, credit is `0`. | Built-in |
| **Elapsed-time ceiling** | Upload and download credit per announce are capped at `TRACKER_MAX_RATE_MIBPS` × elapsed seconds (minimum 1 second). | `TRACKER_MAX_RATE_MIBPS` (default: `100` MiB/s) |
| **Impossible upload alert** | If the claimed upload delta exceeds that ceiling, the tracker records an `impossible_upload` abuse event (credit remains capped). | `TRACKER_MAX_RATE_MIBPS` |
| **No leechers in swarm** | Upload claimed when `other_leechers == 0` is credited as `0`. | Built-in |
| **Oversized upload alert** | If credited upload in a single announce exceeds `torrent_size × (other_leechers + 1)`, the tracker records an `oversized_upload` abuse event. Detection only: credit stands. | Built-in |
| **Proven snatch requirement** | A snatch (completed count and Hit & Run entry) is only recorded when a peer previously seen with `left > 0` later reports `left=0`, once per user and torrent. `event=completed` alone is not enough. | Built-in |
| **Single seed clock** | Seed time and bonus points accrue once per `(user, torrent)` pair via `SeedClock`, regardless of how many peers or spoofed `peer_id` values the user announces. | Built-in |
| **Duplicate announce dedupe** | Identical announces within 2 seconds are ignored. | Built-in |
| **Peers per user per swarm** | Extra peers beyond `TRACKER_MAX_PEERS_PER_USER` are refused. | `TRACKER_MAX_PEERS_PER_USER` (default: `3`) |

## Failed-Lookup Throttling

Implemented in `tracker/src/abuse.rs`:

- Passkeys outside plausible shape (16–128 alphanumeric/`-`/`_` chars) are rejected without querying PostgreSQL for the user lookup; other lookups, such as the torrent lookup on an uncached `info_hash`, may still query PostgreSQL.
- Clients that exceed `TRACKER_MAX_FAILURES_PER_MINUTE` (default: `120`) invalid passkeys or unknown torrents within a 60-second window are refused for the rest of that window with no database access.
- IPv6 clients are grouped by `/64`.
- Crossing the limit emits a single `blocked_client` abuse event per window.

## Optional Client Allowlist

Implemented in `tracker/src/clients.rs` and checked on non-`stopped` `/announce` requests before any database lookup.

::: warning Not a cheat protection
A modified client chooses its own `peer_id` and `User-Agent`. The allowlist keeps unknown or unwanted clients out; it does not stop someone who fakes an allowed client's identity. Treat it as client hygiene, not cheat protection, and pair it with the rate ceiling and abuse alerts above.
:::

| Variable | Description | Default |
|----------|-------------|---------|
| `TRACKER_ALLOWED_CLIENTS` | Comma-separated ASCII `peer_id` prefixes (for example `-qB4,-qB5,-TR4,-DE2`). Unset or empty allows all clients. | All clients |
| `TRACKER_ALLOWED_USER_AGENTS` | Comma-separated case-insensitive `User-Agent` prefixes (for example `qBittorrent/,Transmission/`). Unset or empty allows all `User-Agent` headers. | All user agents |

When both variables are set, a non-`stopped` announce must match both lists. Disallowed clients receive the standard bencoded failure reason `Client not allowed`.

`event=stopped` announces skip the allowlist so a client that was valid before the allowlist was enabled, including a peer restored from a snapshot, can still withdraw and free its slot. A stopped announce never adds or refreshes a peer.

## Hit & Run

Hit & Run tracking is optional and configured from the admin panel with a required seed time. Entries are created only on proven snatches (see above) and reviewed from the admin and moderator views.

## One-Click Passkey Rotation

Members can rotate a leaked passkey in one click from the **Integrations** page (`POST /api/auth/passkey`):

- The new passkey replaces the stored value immediately in PostgreSQL.
- The app publishes a `users` invalidation on Redis (`<REDIS_KEY_PREFIX>tracker:invalidate`) so the Rust tracker drops the cached old passkey when it receives the message. Publication is fire-and-forget and may fail; if the message is delayed or lost, the tracker can still accept the cached old passkey on otherwise permitted announces and scrapes until its 30-second cache TTL expires.
- RSS and Torznab read the same passkey column from PostgreSQL, so the old passkey stops working there as soon as the database update commits, independently of the tracker cache.

## Alerts & Metrics

The tracker appends abuse events to the Redis list `<REDIS_KEY_PREFIX>tracker:abuse_events` (last 1,000 entries):

- `blocked_client` — failed-lookup budget exceeded
- `impossible_upload` — upload claimed beyond `TRACKER_MAX_RATE_MIBPS` × elapsed time
- `oversized_upload` — upload credited beyond `torrent_size × (other_leechers + 1)`

Each event carries the daily keyed hash of the client IP (never the raw address). The web app drains the list every minute into **Admin → Security → Security alerts** and configured webhooks (`DISCORD_WEBHOOK_URL`, `SLACK_WEBHOOK_URL`, `SECURITY_WEBHOOK_URL`).

Aggregate counters are also exposed on the private `/metrics` endpoint:

- `trackarr_tracker_rejected_total{reason="invalid_passkey|unknown_torrent|too_many_peers|blocked_client"}`
- `trackarr_tracker_blocked_clients`

## Regression Tests

The anti-cheat logic is covered by unit tests in:

- `tracker/src/credit.rs` (baseline, deltas, time cap, no-leecher rule, counter resets, `impossible_upload`, `oversized_upload`, `finished_download`, `SeedClock`, `SeedingSets`)
- `tracker/src/abuse.rs` (passkey shape check, failure window budget, IPv6 `/64` grouping)
- `tracker/src/clients.rs` (empty allowlist, `peer_id` prefix, case-insensitive `User-Agent`, combined mode, `stopped` bypass)
- `tests/security/tracker-events.test.ts` (app-side mapping of tracker abuse events to security alerts)
