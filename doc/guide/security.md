# Security Overview

Use this guide to review how Trackarr handles sign-ins, member content and unusual activity. Start with the controls you need for your role.

- **Members** can [secure their account](./two-factor.md) and check [who can see their address](./threat-model.md#what-it-does-not-protect-against).
- **Administrators** can [require two-factor authentication for staff](./two-factor.md#requiring-it-for-staff), [set up alerts](#getting-alerted-outside-the-admin-panel) and [review staff actions](#staff-audit-log).
- **Server operators** can [check the reverse proxy](#reverse-proxy), [review host settings](#host-hardening) and read the [audit results](./security-audits.md).

## Security Layers

| Layer | Protection |
|-------|------------|
| **Authentication** | Zero-knowledge login, optional two-factor (TOTP) that admins can require for staff, PoW anti-abuse, sealed sessions revocable at once, known device tokens against lockout attacks |
| **Requests** | Requests from other origins refused, body size and type checked before reading, rate limits per address and per account |
| **Content** | Descriptions reduced to formatting, links and images to other sites blocked by default, uploads served sandboxed |
| **Database** | SCRAM-SHA-256 auth, prepared statements, connection pool limits, application role without superuser rights |
| **Staff** | Every staff action in an audit log, alerts on the sensitive ones |
| **Redis** | Password auth, command restrictions, memory limits |
| **Network** | Only the reverse proxy is published, proxy headers trusted from it alone, trap paths for scanners |
| **Privacy** | Hashed IPs in peer lists and alerts, no client address in access logs, panic mode |

## Requests From Other Sites

The session cookie is `SameSite=Lax`, which stops other sites but not other origins of the same site: a page on a sibling subdomain could post a form with a visitor's cookie. Browsers state where a request comes from (the `Sec-Fetch-*` headers), so the server refuses anything a page of another origin made the browser send, apart from a visitor following a link. Browsers without these headers are checked on `Origin` for writes.

Clients that are not browsers (the upload CLI, feed readers, Prowlarr, Sonarr) send none of these headers and are not affected.

## Request Bodies

Handlers buffer a body before validating it, so its size has to be bounded first:

- JSON bodies up to 1 MB, file uploads up to 11 MB, each route applying its own smaller limit
- a body without `Content-Length` is refused (`411`)
- only JSON and multipart are accepted (`415` otherwise): an HTML form from another origin can send neither with the right type
- Caddy applies a 16 MB cap in front, and 64 KB on the tracker host

## Rate Limits

Trackarr implements distributed rate limiting to prevent abuse:

| Endpoint | Limit | Action on Abuse |
|----------|-------|-----------------|
| Public API | 100/min | 100+ req/10s → address blocked |
| Mutations | 10/min | `429`, then a block after repeated violations |
| Login | 10/5min per address | `429`, no block |
| Registration | 5/5min | `429`, then a block after repeated violations |
| Tracker | 200/min | Distributed sliding window |

Exceeding a limit answers `429`. An address is blocked only when it exceeds limits in three separate windows within an hour, for 5 minutes at first, doubling each time within 24 hours up to a day. This keeps one fast member, or people sharing an address (VPN exit, carrier NAT), from losing the whole site over a burst.

## Login Protection

Failed logins are counted twice:

- **per account and source address**: after 10 failures in 15 minutes that address is refused for that account, and nobody else is
- **per account, all addresses**: after 20 failures in 15 minutes password logins are paused, except from browsers that already signed in to the account

The exception relies on a known device token: a cookie set at each successful login, derived from the username and the session secret. It proves nothing by itself and only lifts the pause, so an attacker sending wrong passwords for an admin's name cannot keep that admin out. Every username is counted, existing or not, so a refusal never tells whether an account exists.

## Two-Factor Authentication

Any member can add a code from an authenticator app (TOTP) to their sign-in, and admins can require it for moderators and admins. There is no e-mail in Trackarr, so recovery relies on single-use recovery codes, on an admin, or on a command run on the server. Enrolling asks for the password again, a code cannot be replayed, and turning it on signs every other session out. See [Two-Factor Authentication](/guide/two-factor).

## Sessions

Sessions are sealed (encrypted) cookies valid 7 days. Each one carries the account's
`session_version` from sign-in, checked against the database on every authenticated request:
when the version changes, every older cookie is rejected at once (`401`) on every node.
A banned account is refused with `403` for as long as the ban lasts.

The version is bumped when:

- a moderator or admin bans the account (sessions stay revoked after an unban)
- the user clicks **Sign out other devices** in the account menu (the current session is kept)

Panic mode does not sign anyone out: an admin still signed in reaches the restore form in the admin panel, since nobody can log in while verifiers are encrypted. Without a session, the public `/emergency` page offers the same restore with the panic password (see [Remote Panic Trigger](/guide/remote-panic#restoring)).

## Member Content

Torrent descriptions accept Markdown and BBCode, rendered in the browser and reduced to formatting:

- an explicit list of tags and attributes: no `<style>`, no form or input, no `class` or `id`
- three style properties (`text-align`, `font-size`, `color`), which is what BBCode needs
- no image from the site's own pages or API: every viewer's browser would request it with their session
- **links and images to other sites are blocked by default**. A blocked link is shown as text with its address, a blocked image is replaced by the name of its host

Admins change this in **Admin → Security → Torrent descriptions**: allow links, allow images, or keep both blocked and add **trusted hosts** (subdomains included) for both. Pixhost is trusted out of the box because the upload assistant stores screenshots there. The setting applies when a description is displayed, so changing it affects existing torrents too.

An image from a trusted host is still loaded by every viewer, whose address that host sees. Keep the list short.

Forum posts, comments, private messages and shoutbox messages are rendered as plain text.

## IP Privacy

- Peer lists and daily statistics carry a 16-character truncated HMAC-SHA256 hash of the address, keyed with `IP_HASH_SECRET` and scoped to the current UTC date (`YYYY-MM-DD:<ip>`), so hashes cannot be correlated across days
- `IP_HASH_SECRET` must be at least 32 random characters in production and the same on every app node and the tracker; placeholder or short values are refused. Rotation is manual, not scheduled: replace the value everywhere and restart the app nodes and tracker together
- Security alerts strip the client address from the process log. As an accepted retention exception, the Redis inbox (`security:alerts`, last 200 alerts, purged by panic mode) and configured webhooks keep the address so admins can identify its source
- Caddy access logs keep no client address, and query strings lose `passkey` and `apikey`
- By default, the last sign-in address (`users.last_ip`) is stored per account: IP bans and the multi-account guard need it. Admins see it, moderators do not, and panic mode encrypts it. Set `STORE_LAST_LOGIN_IP=false` to stop persisting it (addresses stored before are erased when the server starts); doing so disables the multi-account guard and "ban the user and their last IP": account bans no longer create or update address bans. An address ban made earlier is recorded on the account separately from `last_ip` (also encrypted by panic mode), so unban still removes it after the address is cleared
- A hold's shared-IP list is kept as account relationships recorded when the hold was placed, not as addresses, until staff decide the appeal; clearing `last_ip` does not erase that context
- Peer addresses live in the tracker's memory while a peer is active, since other peers need them to connect

### Tor Browser Notes

- **JavaScript & Web Crypto:** Zero-knowledge registration and login derive the verifier in the browser using Web Crypto (PBKDF2, 100,000 iterations), so JavaScript must be enabled. Higher Tor Browser security levels can slow or restrict client-side crypto depending on configuration.
- **Ephemeral cookies:** Tor Browser clears cookies on exit and on *New Identity*. Sessions and the `knownDevice` anti-lockout cookie will not persist across restarts or new identities.
- **Shared or rotating exit nodes:** Multiple members behind the same exit node can trigger per-IP rate limits or the multi-account guard (unless `STORE_LAST_LOGIN_IP=false` is set).

## Attack Detection

Admins are alerted (admin panel, and Discord or Slack when a webhook is set) on:

- brute force on one account, and on the tracker (invalid passkeys)
- scanners probing trap paths (`/.env`, `/wp-admin`, `*.php`…) and bots filling hidden form fields: see [Honeypots](/guide/honeypots)
- addresses blocked for flooding
- upload claims no connection could carry, or larger than a swarm could take

A trap path requested by a visitor's browser because a page embedded it (an image, a redirect) is answered `404` without a block: otherwise anyone able to show a member an image could lock them out.

### Getting Alerted Outside the Admin Panel

Alerts are always listed in **Admin → Security → Security alerts** (the last 200). That only helps if you are looking at it. A webhook pushes each alert to a place you already watch, which matters most for the alerts you want to act on at once: a wrong [emergency link](/guide/remote-panic), the trigger armed or disarmed, panic mode started.

Three destinations, any combination:

| Variable | Receives |
|----------|----------|
| `DISCORD_WEBHOOK_URL` | A Discord message with the title, severity and details |
| `SLACK_WEBHOOK_URL` | The same as a Slack message |
| `SECURITY_WEBHOOK_URL` | The raw alert as JSON, for anything else (ntfy, a script, your own monitoring) |

**Setup**

1. Create the webhook: in Discord, **Channel settings → Integrations → Webhooks → New Webhook → Copy Webhook URL**. In Slack, an **Incoming Webhook** of a Slack app. Use a private channel: alerts carry client addresses.
2. On the server, add it to `.env` and restart the app:

```bash
cd /opt/trackarr
sudo sed -i '/^#\? *DISCORD_WEBHOOK_URL=/d' .env
printf '\nDISCORD_WEBHOOK_URL=%s\n' 'https://discord.com/api/webhooks/...' | sudo tee -a .env > /dev/null
sudo docker compose -f docker-compose.prod.yml up -d app
```

3. Test it: from a connection you can afford to see blocked for 5 minutes (a phone on mobile data), type `https://your-domain.com/wp-admin` in the address bar. The page answers *not found*, and a *Honeypot path probed* alert must arrive within seconds. Typing matters: a trap path reached by clicking a link on another page is not treated as a scan.

The installer keeps these values when you run it again.

**Good to know**

- The same alert is sent at most once every 5 minutes per address, user or account, across all app nodes.
- Webhooks are only called in production.
- The JSON sent to `SECURITY_WEBHOOK_URL` holds `type`, `severity`, `title`, `description`, `timestamp` and, when known, `ip`, `userAgent`, `endpoint` and `details`.
- A webhook has 10 seconds to answer. One that fails or does not answer in time is logged (`Failed to send security alert to webhook`, `Error sending security alert to webhook`) and not retried. The alert stays in the admin panel.
- Releases up to v1.8.0 accepted these variables in `.env` without passing them to the app: no webhook was ever called. Update, then restart the app as above.

## Security Updates

When a release fixes a vulnerability, its notes carry a **Security** heading. An instance that has not installed it yet shows it to its admins, and only to them:

- a red banner at the top of every page, linking to the update instructions
- in **Admin → Security → Version & Updates**, the update in red with an **Important** badge and the list of security releases still missing, even when a later ordinary release is the newest one

The server reads the public release list on GitHub at most once every 6 hours, and only when an admin is browsing. Set `UPDATE_CHECK=false` to never contact GitHub: the panel then shows no update notice at all, so follow the releases another way.

### Release notes and manual steps

**Admin → Security → Version & Updates** also lists every release the instance has not installed, oldest first, with its notes. When one of them needs a step of your own (a renamed variable, a one-off command, everyone logged out once…), its notes carry an **Upgrade notes** heading (or **Breaking changes**, **Migration**, **Action required**):

- the release gets an orange **Action required** badge, and its upgrade section is shown first, under **Before updating**
- admins see an orange banner at the top of every page until it is installed (the red security banner wins when both apply)

Read those sections in order, then run the update commands shown under the list:

```bash
cd /opt/trackarr &&
git checkout main &&
git fetch --tags origin &&
git merge --ff-only "$(git describe --tags --abbrev=0 --match 'v[0-9]*' --exclude '*-*' origin/main 2> /dev/null || echo origin/main)" &&
sudo ./scripts/install.sh
```

The installer keeps the secrets, the data and the monitoring pairing. If the new version does not work, [roll back](./rollback.md).

A release with no manual step can also be installed with a button on that page, without SSH, when the server opted in: see [Updating from the admin panel](./getting-started.md#updating-from-the-admin-panel). The app gets no access to Docker or to the host for it, and a release with a manual step is never offered there.

For maintainers: the notes are the body of the `release/vX.Y.Z` pull request. Put security fixes under `## Security` and anything an admin must do under `## Upgrade notes`; nothing else is needed.

## Staff Audit Log

Every action a moderator or an admin takes is recorded: who, when, what, on whom, with a one-line summary. Passkeys, API keys, wallet keys and URLs are redacted before anything is stored. Admins read the log in **Admin → Security → Audit log**, newest first, filtered by action or by staff member.

Three kinds of event also raise a [security alert](#attack-detection): an account made admin, a change to where payments are received, and anything about panic mode: failed panic passwords, the [remote trigger](/guide/remote-panic) armed, disarmed or called with a wrong token, and any change to its automatic rules. A stolen admin session that redirects sign-up payments or promotes an accomplice does not go unnoticed.

Members acting on their own content are not logged. In panic mode the summaries are encrypted with the rest.

## Database Role

The application and the tracker connect to PostgreSQL with a role that owns the application tables and nothing else: no superuser rights, no role or database creation, no access to server files or programs. The superuser is kept for administration and backups, with its own password that the application never sees.

New installs get this from the start. An install made before this release keeps working unchanged, and is migrated once with:

```bash
sudo ./scripts/backup.sh
sudo ./scripts/db-split-role.sh
```

## Redis

Redis holds what must be fast and may be lost: rate limit counters, temporary address blocks, security alerts waiting for the admin panel, Torznab request logs and the counters the tracker publishes. Accounts, torrents, ratios and permanent IP bans are in PostgreSQL.

On a single-server install (`docker-compose.prod.yml`):

| Point | Setting |
|-------|---------|
| **Access** | No published port, internal Docker network only, password read from a file (never on a command line) |
| **Commands** | `FLUSHALL`, `FLUSHDB`, `CONFIG`, `KEYS`, `DEBUG` and `SHUTDOWN` are disabled |
| **Memory** | 512 MB at most, least recently used keys evicted first (`allkeys-lru`) |
| **Persistence** | Append-only file written every second, plus snapshots, in the `redis_data` volume. Temporary blocks therefore survive a restart |
| **At rest** | Not encrypted. [Panic mode](./panic-mode.md) deletes the keys that hold passkeys, addresses or search queries (Torznab logs and statistics, the alert inbox, tracker abuse events) instead of encrypting them |

With Torznab request logging enabled, search terms and torrent identifiers remain visible to admins. New entries omit client IPs and user agents and keep only the first eight characters of the passkey. Disabling logging stops new entries. It does not erase existing Redis data. Older entries are filtered on display. The global list holds up to 1,000 requests and each member list holds up to 100. Lists expire after seven days without a new entry.

A temporary block ends within 24 hours. Its entry can stay in Redis longer: it is removed the next time that address shows up, or when the whole list has seen no new block for 24 hours. To keep nothing of Redis on disk, encrypt the disk of the server: turning persistence off would also drop every temporary block at each restart.

The [high-availability](./high-availability.md) stack differs: Redis listens on the private address of its node, `CONFIG` stays enabled because Sentinel needs it, and no memory limit is set.

## Reverse Proxy

Caddy is the only container with published ports. Its version is pinned in `docker-compose.prod.yml`: an update of Trackarr brings the Caddy that release was tested with, security fixes included.

HTTP/3 is off by default: Caddy serves HTTP/1.1 and HTTP/2 over TCP 443 and nothing listens on UDP 443. To turn it on, set this in `.env` and run the installer again:

```bash
CADDY_PROTOCOLS=h1 h2 h3
```

Ports published by Docker are reachable whatever `ufw` says, so no firewall rule is needed for it.

::: tip Updating from v1.9.0 or earlier
HTTP/3 was on until v1.9.0. After the update browsers fall back to HTTP/2 by themselves; add the line above to keep HTTP/3.
:::

## Host Hardening

The server around Trackarr matters as much as the application: a tracker with SSH open to password guessing is one weak password away from a full compromise. The installer offers to run this check, and it can be run at any time:

```bash
sudo ./scripts/harden-host.sh --check   # report only, exit status 1 when something is weak
sudo ./scripts/harden-host.sh           # explain each point and ask before fixing it
```

It covers SSH (keys only, no password for `root`), fail2ban, automatic security updates and the firewall. It never disables password login unless a public key is already in place for the account you sign in with.

## Learn More

- [Threat Model](/guide/threat-model): What Trackarr protects against, and what it does not
- [Audits and Tests](/guide/security-audits): What was attacked and what changed
- [Zero-Knowledge Authentication](/guide/zero-knowledge-auth): How passwords are never transmitted
- [Two-Factor Authentication](/guide/two-factor): Authenticator codes, recovery, staff requirement
- [Panic Mode](/guide/panic-mode): Emergency data encryption
- [Remote Panic Trigger](/guide/remote-panic): Start panic mode from a secret link, without a session
- [Warrant Canary](/guide/warrant-canary): Public statement that no secret order was received
- [Honeypots](/guide/honeypots): Traps for scanners and bots
- [Anti-Cheat & Passkey Rotation](/guide/anti-cheat): Tracker credit caps, abuse alerts, client allowlist, and passkey rotation
- [Community Safeguards](/guide/safeguards): Hateful words filter and multi-account guard
- [Backup & Restore](/guide/backup-restore): Encrypted backups and restore tests
