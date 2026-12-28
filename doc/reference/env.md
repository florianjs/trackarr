# Environment Variables

Complete reference for all environment variables used by Trackarr.

## Required Variables

These must be set for the application to run:

| Variable                | Description                        | Example                               |
| ----------------------- | ---------------------------------- | ------------------------------------- |
| `DATABASE_URL`          | PostgreSQL connection string       | `postgresql://user:pass@host:5432/db` |
| `REDIS_URL`             | Redis connection string            | `redis://:password@host:6379`         |
| `NUXT_APP_SECRET`       | Session encryption key (32+ chars) | Random string                         |
| `TRACKER_SECRET`        | Secret for passkey generation      | Random string                         |
| `IP_HASH_SECRET`        | Secret for IP hashing (at least 32 random characters, same on every app node and the tracker) | `openssl rand -hex 32` |
| `TRACKER_INTERNAL_TOKEN` | Token between the app and the tracker service | `openssl rand -hex 32`          |

## Application Settings

| Variable                   | Description                  | Default       |
| -------------------------- | ---------------------------- | ------------- |
| `NUXT_PUBLIC_SITE_NAME`    | Display name of your tracker | `Trackarr`    |
| `NUXT_PUBLIC_SITE_URL`     | Public URL                   | —             |
| `NUXT_PUBLIC_ANNOUNCE_URL` | Announce URL for torrents    | —             |
| `NODE_ENV`                 | Environment mode             | `development` |
| `PORT`                     | Application port             | `3000`        |
| `TRACKARR_DEMO`            | Set to `true` on a dedicated demo to disable the shoutbox and torrent downloads, including Torznab. New accounts receive 5,000 bonus points. Run `npm run seed:demo` separately to preview the sample data. | `false` |
| `FEDERATION_PEERS` | Optional manual [catalogue pairings](../guide/federation.md), comma-separated `hostname@publicIPv4@pairKey` entries. Server secret. UI invitations work independently of this setting. | Empty |
| `FEDERATION_DISABLED` | Set to `true` on all app replicas before starting a restored database to block catalogue traffic, pairing and activation. Existing policies remain stored until revoked. | Empty (local policy applies) |
| `TRACKARR_PRESERVATION_REPORT` | Path inside the app container to the [local agent report](../guide/preservation.md) on a dedicated read-only mount. No storage access or agent credentials needed. | Empty (disabled) |

## Database

| Variable                | Description                                                         | Default     |
| ----------------------- | ------------------------------------------------------------------- | ----------- |
| `DB_USER`               | Role the app, the tracker and PgBouncer connect with (no superuser) | `tracker`   |
| `DB_PASSWORD`           | Its password                                                        | -           |
| `DB_NAME`               | Database name                                                       | `trackarr`  |
| `PG_SUPERUSER`          | PostgreSQL administration role: backups and maintenance only        | `postgres`  |
| `PG_SUPERUSER_PASSWORD` | Its password, never given to the app, the tracker or PgBouncer      | -           |
| `DB_HOST`               | Database host                                                       | `localhost` |
| `DB_PORT`               | Database port                                                       | `5432`      |

Without `PG_SUPERUSER` and `PG_SUPERUSER_PASSWORD` (installs from before the role split), `DB_USER` is the PostgreSQL superuser itself: run `sudo ./scripts/db-split-role.sh` once, see [Configuration](/guide/configuration#database).

## Redis

| Variable         | Description    | Default     |
| ---------------- | -------------- | ----------- |
| `REDIS_HOST`     | Redis host     | `localhost` |
| `REDIS_PORT`     | Redis port     | `6379`      |
| `REDIS_PASSWORD` | Redis password | —           |

## Security

| Variable            | Description                                                                                         | Default           |
| ------------------- | --------------------------------------------------------------------------------------------------- | ----------------- |
| `POW_DIFFICULTY`    | Registration Proof of Work in bits (16-32), see [configuration](../guide/configuration.md#security) | `22`              |
| `RATE_LIMIT_WINDOW` | Rate limit window (seconds)                                                                         | `60`              |
| `RATE_LIMIT_MAX`    | Max requests per window                                                                             | `100`             |
| `SESSION_MAX_AGE`   | Session lifetime (seconds)                                                                          | `604800` (7 days) |

### Reverse proxy

| Variable          | Description                                                                                                  | Default |
| ----------------- | ------------------------------------------------------------------------------------------------------------ | ------- |
| `CADDY_PROTOCOLS` | Protocols Caddy serves. `h1 h2 h3` turns HTTP/3 on (QUIC, UDP 443), see [Security](../guide/security.md#reverse-proxy) | `h1 h2` |

### Security alerts

Brute force (per account and from the tracker), honeypot hits, blocked IPs and impossible upload claims (possible ratio cheats) are listed in the admin dashboard. To be notified as well, set one or more webhooks (production only, unless `ENABLE_DEV_ALERTS=true`). The same alert is sent at most once every 5 minutes per IP, user or account. Step by step: [Getting Alerted Outside the Admin Panel](/guide/security#getting-alerted-outside-the-admin-panel).

Accepted retention exception: alerts keep the client address in the Redis inbox (`security:alerts`, last 200; panic mode purges the key) and send it to configured webhooks, while the process log omits it.

| Variable               | Description                                                                        | Default |
| ---------------------- | ---------------------------------------------------------------------------------- | ------- |
| `DISCORD_WEBHOOK_URL`  | Discord webhook for security alerts                                                | —       |
| `SLACK_WEBHOOK_URL`    | Slack webhook for security alerts                                                  | —       |
| `SECURITY_WEBHOOK_URL` | Any endpoint: receives the alert as JSON (`type`, `severity`, `title`, `ip`, …)    | —       |
| `ENABLE_DEV_ALERTS`    | Send webhooks outside production too                                               | `false` |
| `HONEYPOT_BAN`         | `false`: honeypot paths (`/wp-admin`, `/.env`, `*.php`…) only alert, without blocking the IP (otherwise each probe blocks it for 5 min) | `true` |
| `STORE_LAST_LOGIN_IP`  | `false`: do not store `users.last_ip` on registration or login (addresses already stored are erased when the server starts; existing address bans remain removable on unban). Disables the multi-account guard and new "ban user and their last IP" address bans | `true` |
| `BROWSER_CACHE_SECONDS` | How long an open tab keeps the categories and the description policy before asking again, in seconds. `0`: on every page; `3600` at most. A higher value sends fewer requests, but a change made by an admin takes longer to show in open tabs | `300` |
| `UPDATE_CHECK`         | `false`: never read the release list on GitHub. The admin panel then shows no update notice, security updates included | `true` |

`IP_HASH_SECRET` must be at least 32 random characters in production and identical on every app node and the tracker. Address hashes are scoped to the UTC date (`YYYY-MM-DD:<ip>`) and cannot be correlated across days. Rotation is manual, not scheduled: replace the value everywhere and restart the app nodes and tracker together.

### Panic watchdog

Only read when a rule of the [automatic trigger](/guide/remote-panic#automatic-trigger-dead-man-s-switch) is on. The defaults suit most servers.

| Variable                          | Description                                                                                                  | Default |
| --------------------------------- | ------------------------------------------------------------------------------------------------------------ | ------- |
| `PANIC_WATCHDOG_PROBES`           | `host:port` targets (comma separated) used to tell whether the server has Internet. A TCP connection is opened, nothing is sent; reaching one is enough | `1.1.1.1:443,9.9.9.9:443,8.8.8.8:443` |
| `PANIC_WATCHDOG_IP_URLS`          | URLs (comma separated) that answer with the address the request came from, as plain text or as an `ip=` line | `https://1.1.1.1/cdn-cgi/trace,https://1.0.0.1/cdn-cgi/trace` |
| `PANIC_WATCHDOG_INTERVAL_SECONDS` | Seconds between two checks (5 to 3600)                                                                       | `60`    |

## Tracker

The tracker is a separate service (`tracker/`, container `trackarr-tracker`). It also reads `DATABASE_URL`, `DB_POOL_MAX` (default `16`), `DB_CONNECT_TIMEOUT`, `DB_KEEP_ALIVE`, `REDIS_URL`, `REDIS_PASSWORD`, the Sentinel variables, `REDIS_COMMAND_TIMEOUT_MS` (default `5000`), `REDIS_KEY_PREFIX` (default `ot:`) and `IP_HASH_SECRET` (≥ 32 characters with `NODE_ENV=production`). `DB_SSL=true` and Redis TLS are not supported by the tracker yet. See [`tracker/README.md`](https://github.com/florianjs/trackarr/blob/main/tracker/README.md).

| Variable                 | Description                                                                 | Default         |
| ------------------------ | --------------------------------------------------------------------------- | --------------- |
| `TRACKER_HTTP_PORT`      | Announce/scrape port (HTTP)                                                 | `8080`          |
| `TRACKER_INTERNAL_PORT`  | Private API port (`/health`, `/metrics`, `/internal/*`)                     | `8090`          |
| `TRACKER_INTERNAL_TOKEN` | Bearer token for `/internal/*`, same value on the app (`_FILE` supported)   | —               |
| `TRACKER_TRUST_PROXY`    | Proxies setting `X-Forwarded-For`: `false`, `true` (one, e.g. Caddy) or a count. Never on a directly exposed port | `false`         |
| `TRACKER_INTERVAL`       | Announce interval (seconds)                                                 | `600`           |
| `TRACKER_SEED_INTERVAL` | Announce interval for peers reporting zero bytes left. Longer intervals delay credit and removal of disconnected peers | `TRACKER_INTERVAL` |
| `TRACKER_MEMORY_LIMIT` | Production Compose memory ceiling for the Rust tracker, including caches and accounting | `1G` |
| `CADDY_MEMORY_LIMIT` | Production Compose memory ceiling for Caddy | `1G` |
| `TRACKER_MAX_RATE_MIBPS` | Credit ceiling per peer (MiB/s)                                             | `100`           |
| `TRACKER_FLUSH_INTERVAL` | Seconds between credit writes to PostgreSQL                                 | `5`             |
| `TRACKER_STATS_INTERVAL` | Seconds between counter publications to Redis                               | `60`            |
| `TRACKER_WARMUP`         | Seconds after start before publishing counters                              | longest interval + 60 |
| `TRACKER_CACHE_CAPACITY` | Entries per lookup cache (users, torrents)                                  | `500000`        |
| `TRACKER_SNAPSHOT_PATH`  | Swarm snapshot written on graceful stop, loaded on start (unset: disabled)  | `/data/swarms.bin` in the image |
| `TRACKER_MAX_PEERS_PER_USER` | Peers one user may have in one swarm | `3` |
| `TRACKER_MAX_FAILURES_PER_MINUTE` | Failed lookups per client (IPv6 /64) before it is refused for the minute | `120` |
| `TRACKER_ALLOWED_CLIENTS` | Comma-separated `peer_id` prefixes allowed on `/announce` (`event=stopped` is always accepted so restored peers can withdraw; unset: allow all) | — |
| `TRACKER_ALLOWED_USER_AGENTS` | Comma-separated case-insensitive `User-Agent` prefixes allowed on `/announce` (`event=stopped` is always accepted; unset: allow all) | — |
| `TRACKER_HEADER_TIMEOUT_SECS` | Time a client gets to send request headers | `10` |
| `TRACKER_MAX_CONNECTIONS` | Simultaneous connections per listener | `10000` |
| `DB_POOL_WAIT_MS` | Longest wait for a database connection (tracker) | `2000` |
| `TRACKER_DEBUG`          | Enable the tracker's debug logs                                             | `false`         |
| `RUST_LOG`               | Log filter, overrides `TRACKER_DEBUG` (driver debug logs print passkeys)    | —               |

The web app reaches the tracker's private API with:

| Variable                 | Description                                  | Default                                              |
| ------------------------ | -------------------------------------------- | ---------------------------------------------------- |
| `TRACKER_INTERNAL_URL`   | Tracker private API URL                      | `http://localhost:8090` (`http://tracker:8090` in Docker Compose) |
| `TRACKER_INTERNAL_TOKEN` | Same value as the tracker                    | —                                                    |

## Paid Registration

See [Paid Registration](/guide/paid-registration).

| Variable                 | Description                                                  | Default |
| ------------------------ | ------------------------------------------------------------ | ------- |
| `MONERO_WALLET_RPC_URL`  | Wallet RPC the app uses (empty: Monero is not offered)       | -       |
| `MONERO_WALLET_PASSWORD` | Password of the view-only wallet file                        | -       |
| `MONERO_DAEMON_ADDRESS`  | Monero node of the bundled wallet service (`host:port`)      | -       |
| `PAYMENT_CHECK_INTERVAL` | Payment watcher interval in ms (minimum 5000)                | `60000` |

The installer sets the Monero variables and adds `monero` to `COMPOSE_PROFILES` when you accept Monero.

## Upload Assistant

See [Upload Assistant](/guide/upload-assistant).

| Variable          | Description                                 | Default                         |
| ----------------- | ------------------------------------------- | ------------------------------- |
| `PIXHOST_API_URL` | Image upload endpoint, for a proxy or tests | `https://api.pixhost.to/images` |

## REST API, Upload CLI and MCP

The three settings below serve the REST API, the upload CLI and MCP. Without a valid origin and cookie key, the REST API, MCP and the CLI browser sign-in stay unavailable. The CLI still accepts a member key while **Allow legacy import tools** is on. See [API authentication](../integrations/rest-auth.md).

| Variable | Description | Default |
| --- | --- | --- |
| `MCP_ORIGIN` | Public origin of the tracker, for example `https://tracker.example`, with no path or trailing slash | Empty (unavailable) |
| `MCP_OAUTH_COOKIE_KEY` | Separate random secret of at least 32 characters, the same on every app replica | Empty (unavailable) |
| `MCP_OAUTH_CLIENTS` | JSON array of the third-party OAuth clients you accept. The upload CLI is registered already | Empty (upload CLI only) |

## Staff VPN

| Variable | Description | Default |
| --- | --- | --- |
| `STAFF_VPN_EXITS` | Exact exit addresses for the [staff VPN check](../guide/staff-vpn.md), comma-separated | Empty (no check) |

## Monitoring

Production only. See [Monitoring](/guide/monitoring).

| Variable                   | Description                                                                                     | Default |
| -------------------------- | ----------------------------------------------------------------------------------------------- | ------- |
| `MONITORING_DOMAIN`        | Domain serving Beszel through Caddy                                                             | `monitoring.localhost` |
| `BESZEL_ADMIN_EMAIL`       | Beszel login email, account created on Beszel's first start only                                | —       |
| `BESZEL_ADMIN_PASSWORD`    | Beszel login password (8+ characters), first start only: change it in Beszel afterwards          | —       |
| `BESZEL_AGENT_KEY`         | Public key shown by Beszel when adding the system (host `/beszel_socket/beszel.sock`)            | —       |
| `BESZEL_AGENT_TOKEN`       | Token shown by Beszel with the key                                                              | —       |
| `COMPOSE_PROFILES`         | Set to `monitoring` once paired, so the Beszel agent starts                                     | —       |

## Example `.env` File

```bash
# Application
NUXT_PUBLIC_SITE_NAME="My Private Tracker"
NUXT_PUBLIC_SITE_URL="https://tracker.example.com"
NUXT_PUBLIC_ANNOUNCE_URL="https://announce.example.com/announce"
NODE_ENV=production

# Database
DB_USER=tracker
DB_PASSWORD=secretpassword
DB_NAME=trackarr
PG_SUPERUSER=postgres
PG_SUPERUSER_PASSWORD=anothersecretpassword

# Redis
REDIS_URL="redis://:redispassword@redis:6379"
REDIS_PASSWORD=redispassword

# Security
NUXT_APP_SECRET="your-32-character-app-secret-here"
TRACKER_SECRET="your-tracker-secret-for-passkeys"
IP_HASH_SECRET="your-ip-hashing-secret"
POW_DIFFICULTY=22

# Tracker
TRACKER_INTERNAL_TOKEN="output-of-openssl-rand-hex-32"
```

::: warning
Never commit `.env` files to version control. Use `.env.example` as a template.
:::

## High Availability

Only needed for a [replicated deployment](../guide/high-availability.md); every default keeps the single-server behaviour.

| Variable                         | Description                                                             | Default     |
| -------------------------------- | ----------------------------------------------------------------------- | ----------- |
| `TRACKER_BACKUP_HTTP_URLS`       | Comma-separated [HA replica URLs](../guide/high-availability.md#announce-continuity). Every entry receives the member's passkey. Never include a partner. | — |
| `REDIS_SENTINELS`                | Sentinels as `host:port,host:port`; enables Sentinel mode               | —           |
| `REDIS_SENTINEL_NAME`            | Sentinel master group name                                              | `mymaster`  |
| `REDIS_SENTINEL_PASSWORD`        | Sentinel password, if they require one                                  | —           |
| `REDIS_SENTINEL_TLS`             | `true` when Sentinels use TLS (the Redis nodes follow `REDIS_TLS`)      | `false`     |
| `REDIS_COMMAND_TIMEOUT_MS`       | Fail Redis commands that get no reply after this delay                  | — (no limit)|
| `DB_CONNECT_TIMEOUT`             | PostgreSQL connect timeout (seconds)                                    | `10`        |
| `DB_IDLE_TIMEOUT`                | Close idle connections after (seconds), `0` = never                     | `30`        |
| `DB_QUEUE_TIMEOUT`               | Refuse a query that waited this long for a free connection (seconds)    | `15`        |
| `DB_KEEP_ALIVE`                  | Seconds before TCP keepalive probes on database connections            | `60`        |

For several PostgreSQL nodes, list them in `DATABASE_URL` and keep only the primary:
`postgres://user:pass@db1:5432,db2:5432/trackarr?target_session_attrs=primary`
