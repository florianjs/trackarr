# Threat Model

What Trackarr is built for, what it protects against, and what it does not. Read this page before choosing Trackarr for a community whose members or operator need anonymity.

## What Trackarr Is For

A private BitTorrent tracker for a small or medium community, served over HTTPS on the public Internet, on a server its operator controls.

It is hardened against the attacks such a site really meets: stolen databases, password guessing, hostile member content, ratio cheating, scanners, and a server that may be seized. It is **not an anonymity system**: it does not hide who runs the site, where it is hosted, or the addresses of its members from each other.

## What It Protects Against

| Threat | What Trackarr does | Guide |
|--------|--------------------|-------|
| **A copy of the database** (SQL injection, leaked dump, stolen backup) | No login password is stored: the database keeps a scrypt hash of a verifier derived in the browser (an install older than v1.0.0 converts its stored verifiers when it starts after the update). Backups can be encrypted with a key that is not on the server | [Zero-Knowledge Auth](./zero-knowledge-auth.md), [Backup & Restore](./backup-restore.md) |
| **Password guessing** | Rate limits per address and per account, Proof of Work at registration, optional two-factor that admins can require for staff, no hint about which usernames exist | [Security](./security.md#login-protection), [Two-Factor Auth](./two-factor.md) |
| **A stolen session** | Sealed cookies, revocable at once, roles checked in the database on every request | [Security](./security.md#sessions) |
| **Hostile member content** (script injection, tracking images) | Descriptions reduced to formatting, links and images to other sites blocked by default, uploads served sandboxed | [Security](./security.md#member-content) |
| **Ratio cheating** | Credit per announce bounded by time and by the swarm, alerts on impossible claims | [Audits & Tests](./security-audits.md) |
| **Logs read later** | No client address in the access logs or in the process log. Peer statistics and the alerts raised by the tracker keep a keyed hash of the address that changes every day. Two records do keep the address, see below | [Security](./security.md#ip-privacy) |
| **A server about to be seized** | Panic mode encrypts the sensitive data with a password the server does not hold, from the admin panel, from a secret link, or by itself when the server loses its network | [Panic Mode](./panic-mode.md), [Remote Panic Trigger](./remote-panic.md) |
| **A secret order** | A dated public statement that expires unless renewed | [Warrant Canary](./warrant-canary.md) |
| **A rogue or hijacked staff account** | Every staff action in an audit log, alerts when admin rights or payment details change | [Security](./security.md#staff-audit-log) |
| **Scanners and floods** | Only the reverse proxy is published, trap paths, automatic address blocks | [Honeypots](./honeypots.md) |

## What It Does Not Protect Against

**Members see each other's addresses.** This is how BitTorrent works: peers connect to each other directly, so any member who joins a swarm learns the addresses of the others. The tracker also holds the address of each active peer in memory. A VPN is each member's own choice.

**The site is on the public Internet.** Its domain names (site, announce, monitoring) are in the DNS and stay forever in the public Certificate Transparency logs. The hosting provider knows who rents the server and sees its traffic. Trackarr has no Tor, I2P or other overlay network support.

**The server sends the code that protects the password.** Zero-knowledge login holds against a copy of the database and against someone reading the traffic. It does not hold against a server that was taken over, or forced, to send modified JavaScript: that code can capture passwords as they are typed.

**A running server holds readable data.** Until panic mode runs, the database is in clear: passkeys, messages, and the last sign-in address of each account, which IP bans and the multi-account guard need (`STORE_LAST_LOGIN_IP=false` stores none and erases the existing ones, at the price of both features, see [Security](./security.md#ip-privacy)). A server seized while running, before anyone triggers panic mode, gives all of it.

**Two records keep client addresses.** The alert inbox of the admin panel (brute force, trap paths) shows the address behind each alert and sends it to the webhooks you set. The Torznab request log keeps the address and the passkey of each request, until you turn it off in the admin panel. Both live in Redis and are deleted by panic mode.

**A powered-off disk is not covered by panic mode.** Panic mode encrypts when it runs. A server switched off and copied was never told to encrypt anything: only full-disk encryption on the host (LUKS, or your provider's encrypted volumes) protects data at rest. The same goes for Redis, whose files on disk are not encrypted.

**Panic mode leaves some things in clear.** Usernames, ratios, who wrote to whom, info hashes and the payment settings stay readable: see [What Stays in Clear](./panic-mode.md#what-stays-in-clear). Backups made before keep everything as it was.

**Payments can be traced.** Bitcoin and Solana are public ledgers: anyone who knows a receiving address can follow the payments made to it. Monero hides amounts and addresses. See [Paid Registration](./paid-registration.md).

**The server talks to other services when you turn them on.** Each one learns the address of your server: TMDB, AniList and TVmaze for posters, the webhooks for alerts, Telegram for the channel bot (it also sees the name and description of new torrents), the chain APIs for Bitcoin, Solana and Nano payments, the screenshot host of the upload assistant, the probes of the panic watchdog. The release list on GitHub is read by default, `UPDATE_CHECK=false` stops it.

**Manual poster searches can reveal catalogue titles.** AniList and TVmaze are off by default. When enabled, the chosen service sees the submitted search and, on save, the selected ID. Its image host sees the server’s IP. [Poster settings](./posters.md#anime-and-cartoons) control each service independently.

**Artwork scans disclose catalogue identifiers to TMDB.** When a manual or scheduled scan needs to look up an eligible film or series with missing artwork, Trackarr sends the release’s TMDB identifier and the configured API key from the server’s IP address.

**Upload and download figures come from the client.** The tracker cannot see transfers. It bounds what an announce can claim and alerts on what a swarm could not have taken, no more.

**Staff are trusted.** Admins see the last sign-in address of each account and can change every setting. Choose them accordingly, and require two-factor for them.

## Partner Peer Discovery

The [peer consent trial](./federation-operations.md#try-the-peer-consent-controls) stores local choices. A future live exchange would expose a participant's public IP, listening port, torrent hash and seeding or downloading role to the named partner and its participating peers. The intended cache limit is 30 seconds per authorized announce. A recipient can retain a copy longer. Withdrawal cannot retract an address already disclosed or break an existing direct connection.

[BitTorrent's private torrent specification (BEP 27)](https://www.bittorrent.org/beps/bep_0027.html) restricts peer discovery by compliant clients to the private tracker. Clients can ignore these rules. An identical info hash on two sites does not create an absolute boundary between their swarms. Members may participate on multiple sites. If separation is essential, exclude that hash from federation or issue a distinct private torrent and require explicit re-enrollment.

## A Higher-Risk Deployment

Trackarr does not provide these: add them yourself when the stakes are higher.

| Point | What to do |
|-------|------------|
| Data at rest | Full-disk encryption on the host |
| Backups | Encrypted with age, copied off the server, the private key kept elsewhere |
| Seizure | Remote panic trigger armed, automatic trigger on, panic password known to more than one person |
| Staff | Two-factor required, few admins |
| Monitoring | Restricted with `MONITORING_ALLOWED_IPS`, or not exposed at all |
| Payments | Monero only, your own node |
| Outbound requests | No TMDB key, AniList and TVmaze off, no webhook, `UPDATE_CHECK=false` |
| Members | A VPN, said clearly in the rules |

Even with all of this, Trackarr does not make its operator or its members anonymous. A community that needs that should look at a tracker reachable only over an overlay network.

## Reporting a Gap

Something missing or wrong on this page is worth an issue. A vulnerability is not: report it privately, see [Security Audits and Tests](./security-audits.md#reporting-a-vulnerability).
