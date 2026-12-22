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
| **No other local downloader** | Upload earns zero credit when no other account is downloading the torrent here, either now or at some point since the previous announce. While one is still active, only the elapsed-time ceiling applies, whatever it reported receiving. If they have all left, credit is limited to the bytes they reported receiving, one copy of the torrent each, for the two most recent accounts. A restart forgets departures. This alone triggers no penalty. | Built-in |
| **Oversized upload alert** | If credited upload in a single announce exceeds `torrent_size × (other_leechers + 1)`, the tracker records an `oversized_upload` abuse event. Downloaders that just left count too. Detection only: credit stands. | Built-in |
| **Proven snatch requirement** | A snatch (completed count and Hit & Run entry) is only recorded when a peer previously seen with `left > 0` later reports `left=0`, once per user and torrent. `event=completed` alone is not enough. | Built-in |
| **Single seed clock** | Seed time and bonus points accrue once per `(user, torrent)` pair via `SeedClock`, regardless of how many peers or spoofed `peer_id` values the user announces. | Built-in |
| **Duplicate announce dedupe** | Identical announces within 2 seconds are ignored. | Built-in |
| **Peers per user per swarm** | Extra peers beyond `TRACKER_MAX_PEERS_PER_USER` are refused. | `TRACKER_MAX_PEERS_PER_USER` (default: `3`) |

## Partner transfers and ratios

**Pilot decision.** Keep credit local. A partner cannot award uploaded bytes, bonus points, completion records or seed time. The administrator-only trial records local choices. Any live exchange would require a new notice and explicit opt-in. Before offering a live trial, choose a local ratio policy that can tolerate the credit gap and tell participants which downloads count.

An announce reports cumulative totals across connections. It gives the tracker no way to assign individual bytes to recipients. The following two transfers used the same private piece size and the same recipient on B. In the second run, a different account on A announced as a downloader and received zero bytes.

| 16 KiB verified by B | Upload credited on A | Download counted on B |
|---|---:|---:|
| Only B was downloading | 0 | 16 KiB |
| A also had a local downloader | 16 KiB | 16 KiB |

The second result illustrates ambiguity. A local downloader makes upload credit possible within the usual rate cap. It does not prove who received the data. Freeleech on B would remove its download charge. A still checks eligibility for local time-based bonuses. Discovery alone cannot create a snatch or an abuse report.

### Comparing the options

Consider two members who each start with 24 GiB uploaded and 24 GiB downloaded. Over a day A sends 24 GiB to B in 24 one-hour sessions. A has another local downloader present during six sessions. Assume all transfers stay under the rate cap and the sender qualifies for the usual seed bonus.

| Policy | Final ratio on A | Final ratio on B | Effect |
|---|---:|---:|---|
| Local accounting | 1.25 | 0.50 | Six GiB of upload credited, 24 GiB of download counted |
| Local accounting with freeleech active on B | 1.25 | 1.00 | No download charge on B, the source still misses 18 GiB of credit |
| Hypothetical extra point per hour without a local recipient, capped at two per day | 1.25 | 0.50 | Two additional points, no change to byte balances |

The last option would reward availability even if no transfer occurred. It remains a simulation. The pilot grants no extra points and never compensates from a partner's counters. The ordinary ten points per eligible seed day are independent of this comparison. Reproduce the assumptions with the Rust test `one_day_ratio_policy_example`.

### Testing two ratio-neutral swarms

On an isolated development machine, run the [peer exercise](./federation-lab.md#rehearse-a-direct-peer-lookup) with `bash tests/federation/v1/run.sh --peers`, then repeat with `bash tests/federation/v1/run.sh --neutral`. Both runs verify the received bytes, repeat completion messages and check the canary shutdown. Only the second run excludes both upload and download deltas for the two synthetic torrents. The one-day example would end at 1.00 on both sides. A local uploader also gives up credit for genuine local transfers on those torrents.

This experiment uses the loopback-only test bridge in the `peer-lab` build. The coordinator fixes the same two hashes on each site at startup. A partner, a client or a change in discovery status cannot select or revoke this rule. It applies to all participants on the selected torrents even after an endpoint expires. Access checks, abuse detection, completion tracking and ordinary seeding bonuses still apply. The standard build has no switch for this experiment.

Operators considering such a policy would need separate agreement on all participating sites, dedicated torrents, clear advance notice and fresh member consent. Mixing policies leaves a one-sided charge or credit. Do not apply a change to an ongoing transfer or convert observations into retroactive corrections.

### Observation limits

The optional `peer-lab` build adds four process counters to the internal metrics listener. Each session is a single, temporary permission for a local seeder. The counters have no member, address, torrent or partner labels. Restart resets them.

| Counter suffix after `trackarr_tracker_peer_lab_` | Meaning |
|---|---|
| `offered_sessions_total` | Local seeder windows sampled by the bridge, including offers that may never reach a client |
| `uncredited_sessions_total` | Sampled windows with a positive, eligible upload delta and no other local downloader |
| `uncredited_claim_bytes_total` | Sum of those reported deltas after the ordinary time and rate ceiling |
| `mixed_sessions_total` | Sampled windows with a positive delta and at least one other local downloader |

A window can enter both categories over time. Late announces after expiry and missed observations under contention can go uncounted. These counters cannot prove a particular transfer, calculate compensation or justify sanctions. No adjustment of member balances is needed when discovery stops.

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
