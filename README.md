<div align="center">

<a href="https://florianjs.github.io/trackarr/">
  <picture>
    <source media="(prefers-reduced-motion: reduce)" srcset="doc/public/trackarr.webp">
    <img src="doc/public/trackarr.gif" width="100%" alt="Trackarr: run a private BitTorrent tracker on your server and invite your community to share. The Kraken rises under a full moon.">
  </picture>
</a>

<img src="doc/public/releases/v2.3.0.webp" width="100%" alt="Trackarr v2.3.0 — Brineborn Cartographer. The Kraken moves a lighthouse island into place on a sea chart.">

[![Node.js](https://img.shields.io/badge/Node.js-26+-339933?style=flat&logo=nodedotjs&logoColor=white)](https://nodejs.org/)
[![Nuxt](https://img.shields.io/badge/Nuxt-4-00DC82?style=flat&logo=nuxtdotjs&logoColor=white)](https://nuxt.com/)
[![Rust](https://img.shields.io/badge/Rust-1.95+-DEA584?style=flat&logo=rust&logoColor=white)](https://www.rust-lang.org/)
[![TypeScript](https://img.shields.io/badge/TypeScript-5-3178C6?style=flat&logo=typescript&logoColor=white)](https://www.typescriptlang.org/)
[![License](https://img.shields.io/badge/License-MIT-blue?style=flat)](LICENSE)
[![Discord](https://img.shields.io/badge/Discord-Join%20us-5865F2?style=flat&logo=discord&logoColor=white)](https://discord.gg/bbbkCPkdRk)

[Features](#-features) • [Product tour](#product-tour) • [Performance](#performance) • [Quick Start](#-quick-start) • [Security](#-security-architecture) • [Documentation](https://florianjs.github.io/trackarr/) • [Live Demo](https://trackarr.florianargaud.com/) • [Discord](https://discord.gg/bbbkCPkdRk)

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="doc/public/screens/dashboard.webp">
  <img alt="Trackarr member dashboard" src="doc/public/screens/dashboard-light.webp">
</picture>

</div>

---

## ✨ Features

| **Privacy & Authentication**        | **Performance**                   |
| ----------------------------------- | --------------------------------- |
| Zero-Knowledge Authentication       | Rust tracker, in-memory swarms    |
| Proof of Work anti-abuse            | PostgreSQL with full-text search  |
| Private torrents (DHT/PEX disabled) | HTTP announce with passkeys       |
| Ratio tracking & enforcement        | Optimized for high concurrency    |

| **Community**                                 | **Automation**                                      |
| --------------------------------------------- | --------------------------------------------------- |
| Bonus points earned by seeding & uploading    | Torznab API for Prowlarr, Sonarr & Radarr           |
| Bonus shop, trophies, animated profiles and avatar frames  | IMDb / TMDb / TheTVDB IDs with ID-based search      |
| Bounties: request torrents with a points pot  | Personal RSS feeds                                  |
| Global freeleech (timed or open-ended)        | Torrent moderation queue                            |
| Forum, shoutbox, comments, reports, invitations, H&R    | UI in 9 languages (EN, FR, ES, DE, IT, ZH, JA, RU, AR)  |
| Private messages between members, with blocks | Light & dark themes, ⌘K command palette             |
| Paid sign-up in Bitcoin, Monero or Solana     | On-chain payment checks, no processor, no spend key |
| Upload assistant: .torrent, MediaInfo, screens, BBCode | Web or CLI, one file or folder in, published torrent out |
| [Cross-seeding and recovery](doc/guide/cross-seed.md) | Batch matching, editable release drafts, optional TMDB artwork and qBittorrent 5 import |
| [Catalogue federation](doc/guide/federation.md) (admin pilot) | Optional private v1 metadata exchange, [transfer limits](doc/guide/federation-operations.md#transfer-limits), [copy protection](doc/guide/federation-operations.md#copy-protection) and [manual succession](doc/guide/federation-operations.md#manual-catalogue-succession). Check [compatibility and rollback](doc/guide/federation-release.md) before upgrading either partner. |

| **Security**                     | **Emergency**                                |
| -------------------------------- | -------------------------------------------- |
| Distributed rate limiting        | **Panic Mode** — Instant database encryption |
| Auto IP blacklisting             | AES-256-GCM protected data                   |
| Sanitized user content (XSS)     | Full restoration with the panic password     |
| Hashed peer IPs in logs & stats  | Unrecoverable without password               |
| Honeypots for scanners and bots  | Remote panic link, no session needed         |
| Staff audit log                  | Warrant canary, expires unless renewed       |

---

## Product tour

Explore the catalogue, compare editions and see how members personalize their profiles. The accounts, messages and activity shown here are fictional.

<details>
<summary>Watch the featured carousel and open the activity panel (8-second GIF)</summary>

![The featured release changes from Solstice to Halcyon. The activity panel opens to show hourly additions and tracker totals.](doc/public/screens/activity.gif)

</details>

| Browse the catalogue | Compare release versions |
| --- | --- |
| [![Torrent list with filters](doc/public/screens/torrents.webp)](doc/public/screens/torrents.webp) | [![Release details and available editions](doc/public/screens/torrent.webp)](doc/public/screens/torrent.webp) |

![Member profile with a custom banner, avatar frame and trophies](doc/public/screens/profile.webp)

| Private messages | Admin dashboard |
| --- | --- |
| [![Member conversation](doc/public/screens/messages.webp)](doc/public/screens/messages.webp) | [![Tracker activity and moderation queue](doc/public/screens/admin.webp)](doc/public/screens/admin.webp) |

---

## Performance

Size the website by concurrent browsing and sign-ins. For the tracker, start with **active peers ÷ announce interval in seconds**. For example, 200,000 peers renewing every 600 seconds average 333 announces/s before starts, stops and retries. One member can have hundreds of active peers.

| Test | Result |
| --- | --- |
| Mixed HTTPS traffic on a shared VPS (5 vCPUs, 5.8 GiB RAM) | In a five-minute run, 1,000 tabs signed in while 200,000 peers were resident and the generator sent 134 fresh HTTPS announces/s. Navigation p95 was 2.36 s overall and 308 ms in the final minute. |
| Signed-in homepage on a local production build | Reusing the page request during server rendering reduced Node CPU time per page from 11.04 to 9.24 ms (16%). |
| [v1.5.0 vs v2.1.0](https://florianjs.github.io/trackarr/guide/server-sizing.html#version-comparison) with 12,020,656 synthetic peers | In three runs per version on the same Mac, median time to compute statistics fell from 2.24 to 1.07 s (52% less). Loading peers took 25% less time. Peak footprint fell from 3.55 to 2.87 GB, while peak RSS rose from 3.52 to 3.63 GB. |
| Tracker maintenance with one million resident peers | In two 90-second trials per build, the [peak health probe latency during maintenance](https://florianjs.github.io/trackarr/guide/server-sizing.html#maintenance-and-client-limits) fell from 925–980 ms to 16–23 ms. The HTTPS generator still missed starts. |
| Cold sort of 347,871 torrents by completed downloads | With the [web cache optimization](https://github.com/florianjs/trackarr/pull/219) in both runs, [batching Redis reads and deferring swarm counts](https://github.com/florianjs/trackarr/pull/221) reduced ranking time from 2.39 to 1.77 s and peak Node RSS from 560 to 303 MiB. |

The VPS test used four vCPUs for the stack, two Nuxt processes and one vCPU for the announce generator. The local tests measured individual components separately. All tests used synthetic data. Allow headroom for login bursts, TLS and database growth.

**How many members can your server hold?** [Test it with one command](https://florianjs.github.io/trackarr/guide/test-your-server.html) and share the result.

Choose a [server size and monthly budget](https://florianjs.github.io/trackarr/guide/server-costs.html), compare [costs and benchmarks across versions](https://florianjs.github.io/trackarr/guide/server-sizing.html#historical-sizing-estimates) or reproduce the [load tests](tests/load/README.md).

## 🔐 Security Architecture

Trackarr is built so that a stolen database is worth as little as possible: passwords never reach the server, and one admin action can turn every sensitive field into ciphertext.

It is a tracker for the public Internet, not an anonymity system. What it protects against and what it does not (peer addresses, a compromised server, a disk seized while powered off) is written down in the [threat model](https://florianjs.github.io/trackarr/guide/threat-model).

<table>
<tr>
<td width="33%" valign="top">

**🔑 Zero-Knowledge login**

The browser derives a verifier from the password. The server only stores a scrypt hash of that verifier.

</td>
<td width="33%" valign="top">

**🚨 Panic Mode**

One button encrypts torrents, credentials and posts with AES-256-GCM, under a key only the panic password can rebuild.

</td>
<td width="33%" valign="top">

**🛡️ Defense in depth**

Proof of Work, distributed rate limits, auto IP bans, hashed IPs in logs. [See below](#-security).

</td>
</tr>
</table>

### 🔑 Zero-Knowledge Authentication

The server **never sees, receives or stores your password**. Key derivation happens in the browser; the server only checks a value it cannot turn back into the password.

#### Registration

```mermaid
sequenceDiagram
    autonumber
    participant B as 🌐 Browser
    participant S as 🖥️ Server
    B->>S: Request Proof of Work challenge
    S-->>B: PoW challenge
    Note over B: Solve PoW (anti-bot)
    Note over B: salt = 32 random bytes<br/>key = PBKDF2-SHA256(password, salt, 100k)<br/>verifier = SHA-256(key)
    B->>S: username, salt, verifier, PoW solution
    Note over S: Store salt + scrypt(verifier)<br/>Password never received
    S-->>B: Session cookie
```

#### Login

```mermaid
sequenceDiagram
    autonumber
    participant B as 🌐 Browser
    participant S as 🖥️ Server
    B->>S: Request challenge for username
    S-->>B: salt + single-use challenge<br/>(decoy salt if the user does not exist)
    Note over B: key = PBKDF2-SHA256(password, salt, 100k)<br/>verifier = SHA-256(key)
    B->>S: username, verifier, challenge (over TLS)
    Note over S: Consume challenge<br/>scrypt(verifier) == stored hash?<br/>constant-time compare
    S-->>B: Sealed session cookie
```

| Property                    | What it protects against                                                                                    |
| --------------------------- | ----------------------------------------------------------------------------------------------------------- |
| **Password never sent**     | A compromised server or TLS-terminating proxy never learns the password, so it cannot be reused elsewhere.  |
| **PBKDF2, 100k iterations** | Makes every password guess expensive, in the browser and for an attacker alike.                             |
| **scrypt-hashed verifier**  | A database dump cannot be replayed to log in: each password has to be guessed through PBKDF2 *and* scrypt. |
| **Single-use challenges**   | Replayed login requests fail. Unknown usernames get a decoy, so failures do not reveal who has an account. |
| **Proof of Work**           | Automated mass registration costs CPU time for every account.                                               |

### 🚨 Panic Mode

The **Panic Button** lets an administrator **encrypt every sensitive field in one transaction**. Afterwards, `.torrent` files are unusable, nobody can log in, and the database reveals neither content nor members, until someone enters the panic password.

```mermaid
stateDiagram-v2
    direction LR
    Normal: ✅ Normal
    Encrypted: 🔒 Encrypted
    Normal --> Encrypted: Panic activated<br/>(admin + panic password)
    Encrypted --> Normal: Restore<br/>(panic password, no login needed)
    Encrypted --> Lost: Panic password lost
    Lost: 💀 Permanently unreadable
```

| Data                                                         | While encrypted                                     |
| ------------------------------------------------------------ | --------------------------------------------------- |
| `.torrent` files                                             | AES-256-GCM ciphertext, cannot be downloaded or used |
| Torrent names, descriptions                                  | Encrypted, shown as `[ENCRYPTED]`                   |
| Size, category, IMDb / TMDb / TheTVDB IDs                    | Cleared, kept encrypted for restoration             |
| Login salts & verifiers, passkeys, last IPs                  | Encrypted: no login, no announce                    |
| Forum, comments, messages, shoutbox, reports, bounties       | Encrypted                                           |
| Request logs, security alerts, abuse events (Redis)          | **Deleted**, not restored                           |

**How it works**

1. The **first admin** sets a panic password at registration (12 characters minimum). Only its hash is stored.
2. **Activate**: Admin → Security → Panic → confirm with the panic password.
3. **Restore**: enter the panic password. Works signed out, rate limited against brute force.

Two companions, both in **Admin → Security**:

- **[Remote panic trigger](https://florianjs.github.io/trackarr/guide/remote-panic)**: a secret link starts panic mode from any device, with no session and no panic password. The server keeps only a public key, so it can encrypt but never decrypt: restoring still needs the panic password. An optional dead man's switch fires it on the server itself after N minutes without Internet, or when the public address changes.
- **[Warrant canary](https://florianjs.github.io/trackarr/guide/warrant-canary)**: a public, dated statement that no secret order was received, with a yellow canary in the footer. It expires unless you renew it, and panic mode removes it: its absence is the signal.

The encryption key is derived from the panic password itself, so the database alone is never enough to decrypt. Encryption and restoration each run in a single transaction: a failure leaves the database unchanged.

| Component      | Algorithm                                         |
| -------------- | ------------------------------------------------- |
| Key derivation | scrypt (32 bytes) from the panic password, random salt |
| Encryption     | AES-256-GCM (authenticated)                       |
| IV             | 12 random bytes, unique per encrypted value       |

> [!WARNING]
> Without the panic password, encrypted data is **permanently lost**. There is no recovery mechanism, by design.


---

## 🚀 Quick Start

### Prerequisites

- **Docker** & Docker Compose (the installer builds the app and the Rust tracker images)
- For development outside Docker: **Node.js** 26+ and **npm** for the app (the version of the Docker image and of CI), **Rust** 1.95+ for the tracker

#### Optional

- **TMDB API key**, to fetch torrent posters from TMDB: free, create one at [themoviedb.org/settings/api](https://www.themoviedb.org/settings/api) (an account is needed). The installer asks for it (Enter to skip) and stores it in `.env` as `TMDB_API_KEY`. Without it, posters can still be uploaded. The server downloads each poster once and serves it itself: visitors never contact TMDB. See the [Posters guide](https://florianjs.github.io/trackarr/guide/posters).

  To add or change the key later, on the server (replace `your-key`):

  ```bash
  cd /opt/trackarr
  sudo sed -i '/^#\? *TMDB_API_KEY=/d' .env
  printf '\nTMDB_API_KEY=%s\n' 'your-key' | sudo tee -a .env > /dev/null
  sudo docker compose -f docker-compose.prod.yml up -d app
  ```

#### DNS Configuration (Required before installation)

> **IMPORTANT**: Before running the installer, you must configure your DNS records to point to your VPS IP address.

Create the following **A records** pointing to your server's IP:

| Subdomain                    | Record Type | Value       |
| ---------------------------- | ----------- | ----------- |
| `tracker.your-domain.com`    | A           | Your VPS IP |
| `announce.your-domain.com`   | A           | Your VPS IP |
| `monitoring.your-domain.com` | A           | Your VPS IP |

> **Note**: DNS propagation can take up to 24-48 hours, but usually completes within a few minutes. The installer will fail to obtain SSL certificates if DNS is not properly configured.

### Option 1: Automated Installation (Recommended)

> **Best for production deployments.** Handles dependencies, secrets, SSL, and systemd automatically.

```bash
# Download and run the installer
curl -fsSL https://raw.githubusercontent.com/florianjs/trackarr/main/scripts/install.sh -o install.sh
chmod +x install.sh
sudo ./install.sh
```

The installer will:

- Install Docker and dependencies
- Generate cryptographic secrets
- Configure firewall rules
- Set up TLS/SSL with Let's Encrypt
- Create systemd service for auto-restart
- Configure PostgreSQL, Redis, Caddy, and monitoring
- Set up Beszel monitoring (host and container stats, alerts)

> **Monitoring**: After installation, open `https://monitoring.your-domain.com` and log in with the monitoring login shown at the end of the install (email and password, also in `.env` as `BESZEL_ADMIN_EMAIL` / `BESZEL_ADMIN_PASSWORD`).
>
> Then pair the agent once: in Beszel, click **Add system** with host `/beszel_socket/beszel.sock`, then run `sudo ./scripts/pair-monitoring.sh` on the server and paste the public key and token it shows. Step by step in the [Monitoring guide](https://florianjs.github.io/trackarr/guide/monitoring#pairing-the-agent).
>
> Application and tracker figures (growth charts, tracker health, security alerts) are in the Trackarr admin dashboard.

### Option 2: Development with Docker

> PostgreSQL is published on `127.0.0.1:5432` only (not reachable from other machines). Without `IP_HASH_SECRET`, development uses a random secret per process.

```bash
# Clone repository
git clone https://github.com/florianjs/trackarr.git && cd trackarr
cp .env.example .env

# Start all services (app + tracker + postgres + redis)
docker compose up -d

# View logs
docker compose logs -f app
```

**Open [http://localhost:3000](http://localhost:3000)**

### Populate a demo instance

Use a separate database and Redis instance for the demo. Set `TRACKARR_DEMO=true` in its `.env`, recreate the app container and register the first administrator. On an existing installation, keep the current administrator. With the production Compose file, use these commands from the project root.

```bash
docker compose -f docker-compose.prod.yml up -d --build
# After the first admin exists, preview the inserts in a transaction that rolls back.
docker compose -f docker-compose.prod.yml exec app npm run seed:demo
# Apply the same inserts.
docker compose -f docker-compose.prod.yml exec app npm run seed:demo -- --apply
```

The seed adds 24 fictional profiles, 96 editions of 12 titles, artwork, comments, forum threads, bounties and the complete cosmetics catalogue. It also stocks upload credit, invites and animated avatars. The fictional accounts have no login credentials. Releases contain metadata and simulated counts only. You can run the seed again to fill gaps. Existing prices, disabled items and account balances are preserved. Leave the bonus shop enabled to let visitors try it.

Demo mode disables the shoutbox and blocks torrent downloads on the website and through Torznab. Newly registered accounts receive 5,000 points. Other features, including uploads and private messages, remain live. Turning off demo mode leaves all seeded data in place.

---

## 🔒 Security

> **For production, always use the install script**: it generates the secrets, sets up HTTPS and offers to harden the server around the tracker.

### Key Security Features

| Layer              | Protection                                                 |
| ------------------ | ---------------------------------------------------------- |
| **Authentication** | ZKE, optional two-factor (TOTP, no e-mail needed) that can be required for staff, PoW anti-abuse, sealed sessions (7 days) revocable at once, roles checked in DB on every request, known device tokens so an attacker cannot lock a member out |
| **Requests**       | Requests from other origins refused (Fetch Metadata, Origin), bodies bounded before they are read, rate limits per address and per account |
| **Content**        | Descriptions reduced to formatting, links and images to other sites blocked by default (trusted hosts set by the admin), sandboxed uploads, passkey-protected RSS & scrape |
| **Database**       | SCRAM-SHA-256 auth, prepared statements, pool limits, not reachable from outside, application role without superuser rights |
| **Staff**          | Every moderator and admin action in an audit log, alerts when admin rights or payment details change |
| **Redis**          | Password auth, command restrictions, memory limits         |
| **Network**        | Only Caddy is published, proxy headers trusted only from `TRUSTED_PROXIES`, trap paths for scanners |
| **Privacy**        | Hashed IPs in peer stats and alerts, no client address and no passkey in access logs. The last login IP is kept per user for IP bans, and peer IPs live in the tracker's memory while a peer is active. |

### Rate Limits

| Endpoint   | Limit   | On Abuse                        |
| ---------- | ------- | ------------------------------- |
| Public API   | 100/min  | 100+ req/10s → address blocked  |
| Mutations    | 10/min   | `429`, block after repeated violations |
| Login        | 10/5min  | `429`, no block. Failures also counted per account |
| Registration | 5/5min   | `429`, block after repeated violations |
| Panic restore| 5/5min   | `429`, block after repeated violations |
| Tracker      | 200/min  | Distributed sliding window      |

A block lasts 5 minutes and doubles for repeat offenders, up to a day.

### 🧪 Security Testing

Trackarr is attacked on purpose before each major release: code review first, then every finding is reproduced against a running production build, fixed, and replayed. The last round (December 2026, on v1.4.0) used a local attack bench, a real browser, and a public demo server.

| Attack | Before | After |
| ------ | ------ | ----- |
| One anonymous request with a crafted 8 KB query string | Site frozen for 45 s | `400` in 3 ms |
| Three anonymous 250 MB request bodies | Memory from 86 MB to 1.7 GB | `413` in 4 ms, memory flat |
| Torrent description with a `<style>`, a fake sign-in banner and a booby-trapped image | Page restyled, viewer's address blocked for 5 min | Markup removed, viewer unaffected |
| Form posted from a sibling subdomain with the admin's cookie | A member was banned | `403` |
| Ten wrong passwords for the admin's username | Admin locked out with the right password | Only the attacker is refused |
| Member edits a torrent while panic mode is on | Restore failed, database stayed encrypted | Edit refused, restore works |
| Tracker: `event=completed` without downloading anything | Snatch and seeding bonus | Ignored |
| Full TCP port scan, forged `X-Forwarded-For` | Ports 22, 80, 443 only; header ignored | Same |

Everything tested, the measurements, what held, and what is still open: **[Security Audits and Tests](https://florianjs.github.io/trackarr/guide/security-audits)**.

```bash
npm run test:security                    # request guards, content policy, rate limits, panic mode...
cd tracker && cargo test                 # announce parsing, credit rules, limiter
sudo ./scripts/harden-host.sh --check    # SSH, fail2ban, firewall, security updates
```

Found a vulnerability? Please report it privately: see [SECURITY.md](SECURITY.md).

When a release fixes a vulnerability, every instance that has not installed it shows a red banner to its admins until they update.

### Production Security Checklist

**Use `install.sh`**: it handles the application side:

- Generates cryptographic secrets (32-64 chars)
- Sets up Caddy with automatic HTTPS, request size caps and address-free access logs
- Network isolation (databases not exposed)
- Offers to check and harden the host (`scripts/harden-host.sh`)

**After install:**

- [ ] Run `sudo ./scripts/harden-host.sh`: SSH keys only, fail2ban, firewall, automatic security updates
- [ ] Schedule `scripts/backup.sh` and copy the backups off the server ([Backup & Restore](https://florianjs.github.io/trackarr/guide/backup-restore))
- [ ] Turn on two-factor authentication for your admin account (user menu → Account security), then require it for staff in **Admin → Security**
- [ ] Review **Admin → Security**: trusted hosts for descriptions, safeguards, panic mode
- [ ] Restrict the monitoring host to your own addresses (`MONITORING_ALLOWED_IPS` in `.env`)
- [ ] Installed before this release? Run `sudo ./scripts/db-split-role.sh` once to take the app off the PostgreSQL superuser

---

## 🏗️ Tech Stack

| Layer    | Technology                          | Purpose                             |
| -------- | ----------------------------------- | ----------------------------------- |
| Frontend | Nuxt 4, Vue 3, Tailwind CSS         | SSR, Composition API                |
| i18n     | @nuxtjs/i18n                        | 8 UI languages                      |
| Backend  | Nitro Server Engine                 | API routes, middleware              |
| Database | PostgreSQL 16 + Drizzle ORM         | Data persistence, full-text search  |
| Cache    | Redis 7                             | Swarm counters, rate limiting, alerts |
| Tracker  | Rust (Tokio, axum), [`tracker/`](tracker/README.md) | HTTP announces & scrapes (no UDP / WebSocket) |
| Crypto   | Web Crypto API, scrypt, AES-256-GCM | ZKE auth, Panic encryption          |
| Monitor  | Beszel + admin dashboard            | Host/container stats, alerting, app metrics |

---

## 🐳 Docker Commands

```bash
docker compose up -d              # Start services
docker compose down               # Stop services
docker compose logs -f            # View logs
docker compose down -v            # Stop + remove volumes
```

### Health Checks

```bash
docker exec trackarr-db pg_isready           # PostgreSQL
docker exec trackarr-redis redis-cli ping    # Redis
docker exec trackarr-tracker /trackarr-tracker --healthcheck && echo ok  # Tracker
```

### Updating

To update your Trackarr installation to the latest version:

```bash
cd /opt/trackarr &&
git checkout main &&
git pull --ff-only origin main &&
sudo ./scripts/install.sh
```

If Git stops, resolve the error before rebuilding. For help, run `bash scripts/diagnose.sh` from your installation and review the [support report](https://florianjs.github.io/trackarr/guide/troubleshooting.html#support-report) before sharing it.

> **Without SSH**: answer yes to "Allow updates from the admin panel?" in the installer, and admins get an update button in Admin, Security, Version & Updates. The app gets no access to Docker or to the server: a small root service checks every request and only installs a newer official release ([details](https://florianjs.github.io/trackarr/guide/getting-started#updating-from-the-admin-panel)).
>
> **Note**: The installer keeps your settings, secrets and data, rebuilds the app and the tracker with the latest code, and checks that both answer. Schema changes are applied automatically at startup.
>
> **Upgrading to the Rust tracker?** The tracker now runs as a separate `tracker` service. Add a shared token to `.env` before rebuilding, or the stack will not start: `echo "TRACKER_INTERNAL_TOKEN=$(openssl rand -hex 32)" >> .env`, then `docker compose -f docker-compose.prod.yml up -d --build`. Swarms refill as clients re-announce (up to 10 minutes); transfer between the last announce before the upgrade and the first one after is not credited.
>
> **Upgrading: monitoring moved to Beszel.** Prometheus, Grafana and the exporters are gone. After pulling, run `docker compose -f docker-compose.prod.yml up -d --remove-orphans` to remove the old monitoring containers. Once you no longer need the history, delete the old volumes by hand (`docker volume ls`, then `docker volume rm <project>_prometheus_data <project>_grafana_data`). Then pair the Beszel agent as described above. `GRAFANA_ADMIN_USER` and `GRAFANA_ADMIN_PASSWORD` can be removed from `.env`.
>
> **Upgrading from 1.5.x?** The session secret is now passed to the app as `NUXT_APP_SECRET` (it was `NUXT_SESSION_PASSWORD`). With the provided compose files nothing changes in `.env`: `NUXT_SESSION_SECRET` is still the value used. A custom deployment must rename the variable. Session cookies change name, so every user is logged out once.
>
> **Upgrading from 0.5.x to 0.6.x?** Follow the steps in the [v0.6.0 release notes](https://github.com/florianjs/trackarr/releases/tag/v0.6.0) (rotate `NUXT_SESSION_PASSWORD`, new required secrets, RSS now needs a passkey).

### Rolling Back

An update went wrong? `install.sh` keeps the images of the last two working versions and dumps the database before each update:

```bash
cd /opt/trackarr
sudo ./scripts/rollback.sh --list     # releases to go back to, backups
sudo ./scripts/rollback.sh v1.6.2     # go back to that release
```

Kept versions come back in seconds, any other release since v1.5.0 is built again from its tag. If the database changed between the two versions, the script stops and asks whether to restore a backup or keep the data. To go forward again once a fixed release is out, run the [update](#updating) commands. Full guide: [Rolling Back](https://florianjs.github.io/trackarr/guide/rollback).

### Troubleshooting

**Full restart (stop and start all services):**

```bash
cd /opt/trackarr
docker compose -f docker-compose.prod.yml down
docker compose -f docker-compose.prod.yml up -d
```

**Full restart with rebuild (if you suspect issues with cached images):**

```bash
cd /opt/trackarr
docker compose -f docker-compose.prod.yml down
docker compose -f docker-compose.prod.yml up -d --build --force-recreate
```

**View logs to debug issues:**

```bash
docker compose -f docker-compose.prod.yml logs -f
docker compose -f docker-compose.prod.yml logs -f app  # App only
docker compose -f docker-compose.prod.yml logs -f tracker  # Tracker only
```

---

## 🧪 Development

```bash
npm run dev              # Start dev server (HMR), without the tracker
npm run build            # Production build
npm test                 # Unit & security tests (Vitest)
npm run db:push          # Push schema changes, guarded SQL and triggers
npx drizzle-kit studio   # Database GUI
```

**Tracker**: `npm run dev` does not start a tracker. Either keep the `tracker` container from `docker compose up -d` (port 8080), or run it from source with Rust 1.95+: `cd tracker && cargo run`, with `DATABASE_URL`, `REDIS_URL`, `REDIS_PASSWORD` and the same `TRACKER_INTERNAL_TOKEN` as the app. See [`tracker/README.md`](tracker/README.md).

**Translations**: strings live in `i18n/locales/<code>/*.json` (en, fr, es, de, it, zh, ja, ru, ar). To add a language, copy `i18n/locales/en/`, translate it, and declare the locale in `nuxt.config.ts` (`i18n.locales`). `tests/i18n-locales.test.ts` checks every locale against English (keys, placeholders, plural forms); languages with more plural forms than English get a rule in `i18n/plural.ts` (Russian and Arabic have one). A right-to-left language sets `dir: 'rtl'` on its locale: `<html dir>` follows it, so use logical Tailwind classes (`ms-`, `pe-`, `start-`, `text-end`…) rather than `ml-`, `pr-`, `left-`, `text-right`.

---

## 🤝 Contributing

1. Fork the repository
2. Create feature branch (`git checkout -b feature/amazing`)
3. Commit changes (`git commit -m 'Add amazing feature'`)
4. Push to branch (`git push origin feature/amazing`)
5. Open a Pull Request

---

## 🙏 Acknowledgements

Trackarr is built on the shoulders of giants. We'd like to thank the following open source projects:

| Project                                                                | Role                        |
| ---------------------------------------------------------------------- | --------------------------- |
| [Nuxt](https://nuxt.com)                                               | Fullstack Vue framework     |
| [Vue.js](https://vuejs.org)                                            | Reactive frontend framework |
| [Tokio](https://tokio.rs) & [axum](https://github.com/tokio-rs/axum)   | Async runtime & HTTP server for the tracker |
| [Drizzle ORM](https://orm.drizzle.team)                                | TypeScript ORM              |
| [PostgreSQL](https://www.postgresql.org)                               | Database                    |
| [Redis](https://redis.io)                                              | In-memory cache             |
| [ioredis](https://github.com/redis/ioredis)                            | Redis client for Node.js    |
| [Tailwind CSS](https://tailwindcss.com)                                | Utility-first CSS           |
| [Chart.js](https://www.chartjs.org)                                    | Charts & visualizations     |
| [Beszel](https://beszel.dev)                                           | Server monitoring & alerts  |
| [VitePress](https://vitepress.dev)                                     | Documentation framework     |
| [Vitest](https://vitest.dev)                                           | Testing framework           |
| [Pinia](https://pinia.vuejs.org)                                       | State management            |
| [Zod](https://zod.dev)                                                 | Schema validation           |
| [Nuxt i18n](https://i18n.nuxtjs.org)                                   | Internationalization        |
| [DOMPurify](https://github.com/cure53/DOMPurify)                       | HTML sanitization           |
| [sanitize-html](https://github.com/apostrophecms/sanitize-html)        | Server-side HTML sanitization |

---

<!-- CONTRIBUTORS:START -->

## 👥 Contributors

Thanks to all our contributors! Sorted by number of commits.

| Avatar | Contributor | Commits |
| :----: | ----------- | :-----: |
| <img src="https://avatars.githubusercontent.com/u/50747004?s=80" width="40" height="40" alt=""> | **[Dim145](https://github.com/Dim145)** | 4 |
| <img src="https://avatars.githubusercontent.com/u/64362443?s=80" width="40" height="40" alt=""> | **[IkiaeM](https://github.com/IkiaeM)** | 3 |
| <img src="https://avatars.githubusercontent.com/u/184500545?s=80" width="40" height="40" alt=""> | **[Leadernelson](https://github.com/Leadernelson)** | 3 |
| <img src="https://avatars.githubusercontent.com/u/176767717?s=80" width="40" height="40" alt=""> | **[BalderSKY](https://github.com/BalderSKY)** | 1 |

<!-- CONTRIBUTORS:END -->

---

## 📄 License

MIT License — see [LICENSE](LICENSE) for details.

---

<div align="center">

**Built with ❤️ for the P2P community**

[Back to top](#-trackarr)

</div>
