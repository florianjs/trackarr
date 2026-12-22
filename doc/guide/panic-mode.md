# Panic Mode

The **Panic Button** allows administrators to **instantly encrypt all sensitive data** in an emergency. Once activated, all torrent files become unusable and user data is unreadable.

## How It Works

```
┌───────────────────────────────────────────────────────────────────┐
│                       NORMAL STATE                                │
│  • Torrents downloadable                                          │
│  • User data readable                                             │
│  • Posts & comments visible                                       │
└───────────────────────────────────────────────────────────────────┘
                              │
                    PANIC ACTIVATED
                              │
                              ▼
┌───────────────────────────────────────────────────────────────────┐
│                      ENCRYPTED STATE                              │
│  • .torrent files → AES-256-GCM encrypted (unusable)              │
│  • Torrent names  → [ENCRYPTED]                                   │
│  • Torrent sizes  → 0                                             │
│  • User credentials → Encrypted                                   │
│  • Posts, messages, IPs → Encrypted                               │
└───────────────────────────────────────────────────────────────────┘
                              │
                    RESTORE (with password)
                              │
                              ▼
┌───────────────────────────────────────────────────────────────────┐
│                       RESTORED STATE                              │
│  Protected data restored, sharing still suspended                 │
└───────────────────────────────────────────────────────────────────┘
```

## Setup

### Setting the Panic Password

The **first administrator** must set a Panic Password during initial setup.

::: danger Critical
Without the Panic Password, encrypted data is **permanently lost**. There is no recovery mechanism, backdoor, or master key.
:::

## Activation

To activate Panic Mode:

1. Go to **Admin → Security → Panic Mode**
2. Confirm with the Panic Password

Encryption begins immediately and cannot be interrupted.

### Without the Admin Panel

Away from your computer, or without a session? Arm the [Remote Panic Trigger](/guide/remote-panic) beforehand: a secret link then starts panic mode from any device, without signing in and without the panic password. Restoring still needs the panic password.

The same trigger has an optional [dead man's switch](/guide/remote-panic#automatic-trigger-dead-man-s-switch): the server encrypts itself after a set time without Internet, or when its public address changes. It is the only way to start panic mode on a server that was unplugged and taken away.

## What Gets Encrypted

Everything below is encrypted in a single database transaction: a crash midway leaves the data unchanged.

| Data | Columns |
|------|---------|
| `.torrent` files | Raw file (completely unusable) |
| Torrents | Name, description; size (set to 0), category, IMDb/TMDB/TVDB ids (cleared, kept encrypted) |
| Users | Passkey, auth salt and verifier, last IP |
| Forum | Topic titles, post content |
| Torrent comments | Content |
| Private messages | Message body |
| Shoutbox | Message body (deleted messages included) |
| Banned IPs | IP and reason |
| Reports | Reason, details, resolution |
| Bounties | Title, description, IMDb id |
| Bonus ledger | Transaction descriptions (they hold torrent names and bounty titles) |
| Sign-up payments | Receiving address, transaction ids, Solana reference (amounts, statuses and dates stay) |
| IP appeals | Member's message, staff note |
| Shoutbox mutes | Reason |
| Audit log | Summary and details of every staff action (action code, actor and time stay) |
| Federation | Operator and zone labels on custody checks, private key of the site identity (opens the deposits held for partners) |

Sealed deposits, including optional images, remain encrypted for their custodians. Signed custody records retain hashes, image roles, lengths and checksums. Panic mode does not recall copies already held by partners.

### What Gets Deleted

The database transaction removes the warrant canary, outstanding pairing invitations, source measurements and calls for seeders. It switches off source monitoring and invalidates active federation leases and peer sharing permissions. Used invitation identifiers remain for replay protection.

Logs that hold passkeys or IPs are deleted from Redis, not encrypted, and are **not restored**:

| Redis key | Content |
|-----------|---------|
| `torznab:logs`, `torznab:user:logs:*` | Torznab requests: passkey, IP, query, user agent |
| `torznab:user:stats` | Torznab usage per passkey |
| `torznab:blocked` | Torznab blocks per passkey (blocked users must be blocked again) |
| `security:alerts` | Admin alert inbox (IPs, user agents); webhooks already received them |
| `tracker:abuse_events` | Pending tracker abuse events (IPs) |

### What Stays in Clear

- Federation link identifiers, policy, activity counters, info hashes, inventory revisions, withdrawals and signed custody records. Stored pairing secrets keep their separate encryption.

- Usernames, roles, ratios, bonus points and timestamps
- Info hashes: the tracker and torrent stats reference them
- Relations (who wrote what, who talks to whom, invitations, who was held or muted, which staff member acted and when)
- Settings, uploaded images, tags and categories. Settings include the payment configuration: the Bitcoin extended public key and the Solana receiving address
- Sign-up payments: currency, amounts, status, dates and the wallet index of each invoice. Limits: the Bitcoin index and the extended public key kept in the settings give the Bitcoin address back, and payment dates can be matched against the public chains. Panic mode hides the direct link (addresses, transaction ids, Solana references), not a determined chain analysis
- Audit log entries written after the encryption (the encryption itself, restore attempts, what staff do meanwhile)
- The process log (container output): security alerts are written there without the client address, but it is not purged. Alerts already sent to a webhook keep the address
- Rate-limit and DDoS keys in Redis (`ratelimit:*`, `ddos:*`): they expire within 24 hours and protect the restore endpoint against brute force
- The tracker service's memory: peers (with their IPs) expire after their announce interval; a snapshot file holding them is written only on shutdown

### While Encrypted

The site keeps running, but nobody can log in (verifiers are encrypted) and the tracker refuses every announce (passkeys are encrypted). IP bans are inactive since banned IPs are encrypted too. Members already logged in may keep posting: posts, comments, messages and shouts written meanwhile stay in clear and are kept as is on restore, like accounts registered meanwhile. Uploads are refused until restore, torrents cannot be edited and categories cannot be deleted. The payment watcher is paused: invoices are not checked and unpaid accounts are not purged until restore. The [warrant canary](/guide/warrant-canary) is removed when panic mode starts and is not published again by the restore.

## Restoration

To restore from Panic Mode:

1. Go to **Admin → Security → Panic Mode**
2. Enter the original Panic Password
3. Click **Restore**

Restore with the same application version that started panic mode or a compatible newer version. Older builds cannot decrypt the custody labels added in this release.

Active [federation links](/guide/federation) remain in quarantine. Check the incident and the partner identities before publishing a new canary. Both operators must manually resume a suspended relationship after verification. A revoked link stays closed. Re-enable source monitoring separately to start collecting new measurements.

Panic mode cannot recall copies already delivered to other operators, erase existing backups or stop an independently operated preservation agent.

Nobody can sign in while the data is encrypted. If no admin session is left open, open `/emergency` on your site: the page has a **Restore the database** form that needs only the panic password.

## Encryption Details

| Component | Algorithm |
|-----------|-----------|
| Key Derivation | scrypt (32 bytes output) |
| Encryption | AES-256-GCM |
| IV | 12 bytes random, per value |
| Authentication | GCM tag (prevents tampering) |

A run started by the [remote trigger](/guide/remote-panic) uses a random key instead of one derived from the panic password, sealed for a key pair that only the panic password opens: see its [encryption details](/guide/remote-panic#encryption-details).

## Use Cases

Panic Mode is designed for scenarios where data protection is paramount:

- **Server compromise** — Render stolen data useless
- **Shutdown** — Secure cleanup when closing the tracker
- etc.

## Best Practices

1. **Test restoration** — Practice the restore process BEFORE you need it
2. **Multiple backups** — Store the Panic Password in multiple secure locations
3. **Password managers** — Use a password manager for the Panic Password
