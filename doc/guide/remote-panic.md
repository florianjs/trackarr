# Remote Panic Trigger

The remote panic trigger starts [Panic Mode](/guide/panic-mode) from a **secret link**: no session, no panic password, no access to the admin panel. Open the link on any device, press one button, and the site encrypts itself.

It runs entirely on your server. No third-party service is involved.

## Why

The panic button of the admin panel assumes three things: you are at a device where you are signed in as admin, you have the panic password at hand, and you have a minute to type it. An emergency rarely leaves you all three.

| Situation | Panic button | Remote trigger |
|-----------|--------------|----------------|
| You are away, with only a phone | Sign in, second factor, panic password | Open the link, press the button |
| Your computer was taken, your session with it | Not reachable | Works from any device |
| You cannot act yourself | Nobody else can | Someone you trust holds the link |
| You want a machine to do it (script, monitoring, home automation) | Not possible | One HTTP request |
| The server is unplugged and taken away | Not reachable | The [automatic trigger](#automatic-trigger-dead-man-s-switch) fires on the server itself |

The trigger does not weaken panic mode: **encrypting needs the link, decrypting still needs the panic password**. Someone who steals the link can take the site down, and nothing more. Someone who seizes the server after the trigger fired finds nothing that decrypts the data.

## How It Works

The usual panic run derives the encryption key from the panic password you type. A link has no password to type, and storing the password or the key on the server would hand them to whoever takes the server. The trigger solves this with a key pair:

```
ARMING (once, in the admin panel, panic password typed)
  • a key pair is created
  • public key  → stored in clear
  • private key → stored encrypted under the panic password
  • link token  → shown once, only its hash is stored

TRIGGER (the link, no password)
  • a random key encrypts everything
  • that key is sealed with the public key, then forgotten
  • the server now holds nothing that opens it

RESTORE (panic password)
  • panic password → opens the private key → opens the random key → decrypts
```

What the server stores, and what it is worth to someone who copies the database:

| Stored | Lets them |
|--------|-----------|
| SHA-256 of the link token | Nothing: the token cannot be computed back |
| Public key | Encrypt, never decrypt |
| Private key, encrypted under the panic password | Nothing without the panic password |
| Sealed data key (after a trigger) | Nothing without the private key |

## Setup

You need the panic password set when the first admin account was created.

1. Go to **Admin → Security → Remote panic trigger**.
2. Click **Arm the trigger** and enter the panic password. It is used once, to protect the private key, and is not stored.
3. A dialog shows your **panic link** and the equivalent **command**. This is the only time they are shown.
4. Save the link before closing the dialog (see below), then click **I saved it**.

The card now reads **Armed since** with the date. Every admin receives a security alert saying that the trigger was armed, and the action is written to the audit log.

### Where to Keep the Link

Whoever holds the link can encrypt the whole site, so treat it like a key:

- **Do**: a password manager you can open from your phone, a note on an encrypted device, a printed copy in a safe place, a trusted person.
- **Do not**: a chat message, an email, a shared document, a bookmark synced to a work account.
- Keep at least one copy **away from the server and from the computer you administer it with**. If both are taken, that copy is the one you will use.

If you think the link leaked, click **Create a new link**: the old one stops working at once.

### Test It

Do not wait for an emergency to find out whether it works. On a quiet day:

1. Open the link, press **Encrypt everything now**.
2. Check that the site is encrypted (nobody can sign in).
3. On the same page, click **Restore the database** and enter the panic password.
4. Arm the trigger again: a link works once.

The site is unusable between steps 1 and 3, and the [warrant canary](/guide/warrant-canary) is removed by panic mode. Plan a short maintenance window.

## Using It

### From the Link

Open the link. A page explains what is about to happen and shows one button: **Encrypt everything now**. Nothing happens until you press it, so opening the link by mistake, or an app fetching a preview of it, encrypts nothing.

The page then confirms that the database is encrypted. Encryption runs in a single transaction: it either completes or changes nothing.

### From a Command

The command shown at arming does the same without a confirmation step:

```bash
curl -X POST https://tracker.example/api/panic/trigger \
  -H 'Content-Type: application/json' \
  -d '{"token":"YOUR_TOKEN"}'
```

The token is the part of the link after `#`. The answer is `{"success":true,"alreadyEncrypted":false}` when the run completed, and `401` when the token is wrong.

### From Anything Else: Phone Shortcut, SMS, Mail

Trackarr does not read mail or SMS itself. It exposes one HTTP endpoint, and anything able to send that request can fire the trigger:

- **Phone shortcut**: an automation app (Shortcuts on iOS, Tasker on Android) with a "send a web request" action: method `POST`, JSON body `{"token":"..."}`. Bind it to a home-screen icon.
- **SMS or mail gateway**: any tool you run that reacts to an incoming message by running a script. The script is the command above.
- **Monitoring**: an alert rule that calls the endpoint when a condition you define is met.

Example of a script for such a gateway, with the token read from a file only root can read:

```bash
#!/bin/sh
# /usr/local/bin/trackarr-panic: fire the remote panic trigger
exec curl -fsS -X POST https://tracker.example/api/panic/trigger \
  -H 'Content-Type: application/json' \
  -d "{\"token\":\"$(cat /etc/trackarr-panic.token)\"}"
```

Two things to keep in mind when you build a gateway:

- **The sender of a mail or an SMS can be forged.** If receiving a message is enough to fire the script, then the receiving address or number is the secret: use one that nobody can guess and that is used for nothing else.
- The gateway needs its own copy of the token. Someone who reads it can encrypt the site, never decrypt it.

## Restoring

Nobody can sign in while the site is encrypted, so restoring does not need a session:

1. Open `https://tracker.example/emergency` (the link without its token works too).
2. Click **Restore the database**.
3. Enter the panic password.

An admin whose session is still open can also restore from **Admin → Security → Panic Mode**, and the API works as before:

```bash
curl -X POST https://tracker.example/api/admin/panic/restore \
  -H 'Content-Type: application/json' \
  -d '{"panicPassword":"YOUR_PANIC_PASSWORD"}'
```

If the emergency page reports pending Redis cleanup, ask an administrator to
open **Admin → Security → Panic Mode** and resume it when Redis is available.
API callers should make the same handoff when the restore response returns
`redisPurged: false`. In either case, the database has been restored.

::: danger The panic password is the only way back
The remote trigger makes panic mode easier to start, not easier to undo. Without the panic password the data is lost, exactly as with the panic button.
:::

## One Shot

A link works **once**. The run that it starts consumes it:

- after a restore, the card reads **Not armed**: arm the trigger again to get a new link
- opening a used link says that the database is already encrypted (while it is), or that the link is not valid (after a restore)

Starting panic mode from the admin panel does not consume the link: it stays armed for the next time.

## Automatic Trigger (Dead Man's Switch)

A link needs someone to press it, and a server that can be reached. Neither holds when the server is unplugged and carried away. The automatic trigger covers that case: **the server watches its own connection and encrypts itself** when it looks like it was taken.

It uses the armed trigger: the server holds a public key, so it can encrypt by itself and still cannot decrypt.

### The Two Rules

| Rule | Fires when | Covers |
|------|------------|--------|
| **No Internet** | The server reached none of its probe targets for N minutes in a row (5 to 1440) | Unplugged from the network. Started again somewhere without a network |
| **Public address changed** | The server sees itself answering from another public address, three readable checks in a row (a check that cannot read the address neither counts nor clears the count) | Started again behind another connection: an office, a lab, another data centre |

Together they cover a server restarted elsewhere: over there it either has no Internet (first rule) or goes out through another address (second rule). The delay of the first rule starts again from zero at every start of the app, so a server powered on in an isolated room encrypts itself N minutes after it boots.

Checks run every minute. Each app node checks its own connection.

### Setup

1. Arm the remote trigger (see [Setup](#setup)). The rules do nothing while it is not armed.
2. In **Admin → Security → Remote panic trigger → Automatic trigger**, tick the rules you want:
   - **Encrypt when the server has no Internet**, and a delay in minutes
   - **Encrypt when the public address of the server changes**
3. Click **Save**.

Saving checks that a rule would not fire right away: the "no Internet" rule is refused if the server cannot reach its probe targets now (outgoing connections blocked by a firewall, for instance), and the address rule is refused if the server cannot read its public address, or already answers from another address than the recorded one. When the address rule is turned on, the current address becomes the reference. Only its hash is stored, and the admin panel never shows it.

Every change of the rules alerts all admins and is written to the audit log.

Disarming the trigger, replacing the link or changing a rule is obeyed at once, even by a check that was already running: right before encrypting, the server looks again at the trigger and at the rule it is about to act on.

### Choosing the Delay

The delay is a trade between reaction time and false alarms:

| Delay | Reacts | Risk |
|-------|--------|------|
| 5 to 15 minutes | Fast | Any short outage at your host encrypts the site |
| 30 to 60 minutes | Within the hour | Survives most outages and maintenance windows |
| Several hours | Slow | Leaves that long to copy a running server that stays unplugged |

A false alarm costs downtime, not data: you restore with the panic password and arm again. Still, **if you are not sure you can produce the panic password at any time, do not turn these rules on.**

### After It Fired

The watchdog consumed the armed trigger, like the link would have. Once the server is back in your hands:

1. Restore with the panic password (see [Restoring](#restoring)).
2. If the server legitimately moved to another address, click **Record the current address instead** first. The rules stayed saved with the old address: armed again as they are, the address rule would fire once more a few checks later.
3. Arm the trigger again: the rules become active again.

The audit log holds an entry saying which rule fired. The alert only reaches your webhooks if the server still had a way out at that moment.

### What It Probes

By default the server opens a TCP connection to three well-known public resolvers (`1.1.1.1`, `9.9.9.9`, `8.8.8.8`, port 443) without sending anything, and reads its public address from Cloudflare's trace endpoint. These are the only outside contacts, they happen only while a rule is on, and both lists can be replaced with hosts of your own: see `PANIC_WATCHDOG_PROBES` and `PANIC_WATCHDOG_IP_URLS` in the [environment reference](/reference/env#panic-watchdog).

### Limits of the Watchdog

- **An outage is not a seizure, and the server cannot tell them apart.** Losing the uplink for longer than the delay encrypts the site. So does a host that renumbers your server, if the address rule is on.
- **It needs a running app.** A server that is powered off and whose disk is copied on another machine never runs the watchdog. Only full-disk encryption protects that case.
- **It needs the database.** With the database on another machine, a server cut from the network cannot encrypt it.
- **Replicated setups**: one node losing its own uplink encrypts the shared database for everyone. Prefer a long delay, or leave the "no Internet" rule off.
- **The address rule needs an outside observer.** A server cannot know its public address alone. If the address service is unreachable while the server is otherwise online, the check is skipped, not counted as a change.
- **Local addresses are not visible.** The app runs in a container and does not see the addresses of the host's network cards. A move to a private network is caught by its effects (no Internet, or another public address), not by the local address itself.

## Disarming

**Admin → Security → Remote panic trigger → Disarm** deletes the key pair and the token hash. The link stops working at once. Admins receive a security alert: disarming is what someone who wants the site unprotected would do first.

## What Protects the Trigger

| Risk | Protection |
|------|------------|
| Guessing the token | 256 random bits: out of reach of guessing at any speed. Wrong tokens are still limited to 5 per 5 minutes per address, and repeat offenders are blocked |
| Someone filling the limiter so that your link is refused | The link is checked before the limiter: a request carrying the right token is never counted and never rate limited |
| Token read from server logs | It travels in the URL fragment (after `#`), which browsers never send. The page sends it in the body of a `POST` |
| Link preview (chat app, mail scanner) fetching the page | The page load does nothing: only the button sends the request |
| Token read from the database or a backup | Only its SHA-256 is stored |
| Someone probing the endpoint | Every wrong token raises a security alert and an audit log entry. The answer is the same whether a trigger is armed or not |
| Stolen admin session arming or disarming silently | Arming needs the panic password. Arming and disarming both alert every admin |
| Retry after a proxy timeout | A request arriving while the site is already encrypted answers "already encrypted" and changes nothing |

## Limits

Read these before relying on the trigger:

- **A leaked link is a denial of service.** Its holder can encrypt the site whenever they want. You get it back with the panic password, but the site is down meanwhile. Rotate the link if in doubt.
- **The server must be reachable.** The link is an HTTP request to your server. If the server is switched off, unplugged from the network, or its domain no longer points to it, the request never arrives and nothing is encrypted. The [automatic trigger](#automatic-trigger-dead-man-s-switch) covers the server that is still running but cut off.
- **It protects a running server, not a disk.** Panic mode encrypts the data when it runs. A server that is powered off and copied without ever starting again was never told to encrypt anything. Only full-disk encryption on the host (LUKS, or your provider's encrypted volumes) protects data at rest. Use both.
- **An address blocked by the site is blocked for the link too.** The site blocks an address that floods it or probes [trap paths](/guide/honeypots), for every page. If you share that address with whoever caused the block (a VPN or Tor exit, an office), the link is refused from there until the block ends: use another connection, such as mobile data.
- **Backups are not touched.** Panic mode encrypts the live database. Backups made before keep the data as it was: see [Backup & Restore](/guide/backup-restore) for encrypted backups.
- What panic mode leaves in clear is listed in [Panic Mode](/guide/panic-mode#what-stays-in-clear). The trigger changes nothing to that list.

## Encryption Details

| Component | Algorithm |
|-----------|-----------|
| Key pair | X25519 |
| Private key at rest | AES-256-GCM, key from scrypt (panic password + random salt) |
| Data key | 256 random bits, generated at trigger time |
| Sealing the data key | Ephemeral X25519 key agreement, HKDF-SHA256, AES-256-GCM |
| Data | AES-256-GCM, 12-byte random IV per value (same as the panic button) |
| Link token | 256 random bits, stored as SHA-256 |

## Checklist

- [ ] Trigger armed, card reads **Armed since**
- [ ] Link saved in at least two places, one of them away from the server and from your computer
- [ ] Panic password stored separately from the link
- [ ] Full run tested once: trigger, restore, arm again
- [ ] Alerts reach you: `DISCORD_WEBHOOK_URL`, `SLACK_WEBHOOK_URL` or `SECURITY_WEBHOOK_URL` is set (see [Getting Alerted Outside the Admin Panel](/guide/security#getting-alerted-outside-the-admin-panel)), so that arming, disarming and wrong tokens do not go unnoticed
- [ ] Automatic trigger: rules chosen on purpose (on or off), delay long enough for your host's usual outages
- [ ] Host disk encrypted, for the case where the server is taken while powered off
