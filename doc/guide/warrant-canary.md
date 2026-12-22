# Warrant Canary

A **warrant canary** is a public, dated statement saying that the site has received no secret order: no search, no seizure, no request for member data, no order to stay silent. It is renewed on a regular schedule. The day it is not renewed, or disappears, members understand that something happened, without the staff having said anything.

Trackarr gives you both halves of it:

- a public page, `/canary`, with the statement, its date and its expiry
- a **yellow canary** in the footer of every page, shown only while the statement stands

## Why

Authorities can order a site to hand over data, and in the same breath forbid it from telling anyone (a gag order). Once that happens you may not be allowed to warn your members.

A canary turns the problem around. You may be forbidden to say "we were served". You are much harder to force to keep saying "we were not served". So you say it regularly while it is true, and stop when it is not. Silence becomes the message.

The name comes from the canaries that miners carried underground: the bird stopped singing before the air became dangerous for people. The footer bird is the same idea, in the most literal form: **as long as you see it, nothing happened. When it is gone, assume something did.**

::: warning A signal, not a shield
A canary protects nobody by itself and is not legal advice. Whether an authority can order you to keep one alive depends on where you and your server are, and has rarely been tested in court. It gives your members one honest signal. Decide beforehand what you will do the day you cannot renew it.
:::

## How It Works

| State | Page `/canary` | Footer bird |
|-------|----------------|-------------|
| **Valid**: published, not expired | Statement, "stands until" date | Yellow canary, links to the page |
| **Expired**: not renewed in time | Statement greyed out, "expired on" date, treated as withdrawn | Gone |
| **None**: never published, removed, or stopped by panic mode | Warning that an absent canary is a warning | Gone |

Rules that make it trustworthy:

- **It expires by itself.** You choose how many days a statement stands. Past that delay it is expired, with no action from anyone. Doing nothing kills the canary: that is the point, because doing nothing is exactly what you can still do under a gag order.
- **Renewing is always a deliberate act.** There is no automatic renewal, on purpose. A canary that a cron job keeps alive says nothing about what you know.
- **The page is public.** `/canary` and `GET /api/canary` need no account: members, visitors and monitoring tools can all check it.
- **Panic mode removes it.** Starting [Panic Mode](/guide/panic-mode), from the admin panel or the [remote link](/guide/remote-panic), deletes the canary. A statement that nothing happened must not outlive an emergency. Publish it again after the restore if it is still true.
- **Federated sites check one another.** [Catalogue federation](./federation.md#canary-suspension-and-manual-recovery) requires a current statement on both sites. Removal, expiry or panic suspends affected links, including export-only links. Restoring a statement never resumes a suspended link automatically. Each operator must verify the partner and manually resume.
- **Readers check their own clock.** The bird and the page compare the expiry date with the visitor's time, so a tab left open for days does not keep showing a valid canary.

## Setup

### 1. Choose a Schedule

Pick a validity you will actually keep up with. 30 days with a renewal every three weeks is a common choice. Short delays give a fresher signal and more chances to forget: an accidental expiry worries members for nothing.

Put the renewal in your calendar before you publish.

### 2. Write the Statement

Say precisely what has not happened, and nothing you cannot stand behind. **Admin → Security → Warrant canary → Insert an example** gives a starting point:

```
This site and its staff have received:

- no search or seizure of any kind
- no request for member data
- no order to stay silent about any of the above

This statement is renewed regularly. If it expires or disappears,
assume it no longer holds.
```

The text is shown exactly as written, as plain text.

### 3. Sign It (Recommended)

Unsigned, the canary proves only that someone with admin access to the site renewed it. That includes anyone who took over the server or an admin account. Signed with a key that never touches the server, it proves that **you** renewed it.

One-time preparation, on your own computer:

```bash
# Create a key (keep the private key off the server, and back it up)
gpg --full-generate-key

# Export the public key and note its fingerprint
gpg --armor --export you@example.org > canary-key.asc
gpg --fingerprint you@example.org
```

Publish the public key and its fingerprint **somewhere other than the site**: a profile on another platform, a key server, the forum signature of a staff member on another community. A key that only the site vouches for can be replaced by whoever controls the site.

For every publication and every renewal:

```bash
# canary.txt: the statement, with today's date and something recent
gpg --clearsign canary.txt      # creates canary.txt.asc
```

Put two things inside the signed text, since the signature covers only what is in it:

- **the date**, and the date by which the next one is due
- **proof that it was not signed in advance**: a headline of the day, or the hash of the latest Bitcoin block

```
-----BEGIN PGP SIGNED MESSAGE-----
Hash: SHA512

Warrant canary of tracker.example, 19 December 2026.
Next statement due by 18 January 2027.

As of this date, tracker.example and its staff have received:
- no search or seizure of any kind
- no request for member data
- no order to stay silent about any of the above

Latest Bitcoin block: 0000000000000000000…
-----BEGIN PGP SIGNATURE-----
…
-----END PGP SIGNATURE-----
```

Paste the **whole block**, from `-----BEGIN PGP SIGNED MESSAGE-----` to `-----END PGP SIGNATURE-----`. Trackarr stores it byte for byte: one changed space would break the signature.

### 4. Publish

1. Go to **Admin → Security → Warrant canary**.
2. Paste the statement (signed or not).
3. Set **Valid for (days)**.
4. Click **Publish**.

The card shows **Valid until** with the date, the yellow canary appears in the footer, and `/canary` shows the statement. Check the public page once, signed out.

### 5. Renew

Before the expiry date:

- **Signed canary**: write a new statement with the new date and a new proof of freshness, sign it, paste it over the old one, click **Publish again (renew)**.
- **Unsigned canary**: click **Publish again (renew)**. The same text is dated today and stands for the chosen number of days again.

Renewing restarts the delay from now, not from the previous expiry.

## The Day Something Happens

Do nothing. Do not renew. The statement expires, the bird disappears, the page says the statement was not renewed.

To send the signal at once instead of waiting for the expiry, click **Remove**: the bird disappears and the page warns that an absent canary is a warning. `/canary` changes at once. The bird of a page that a member already has open follows within 5 minutes, or at their next page load.

Never edit the statement into something false to keep the bird alive, and never renew a statement that is no longer true. A canary is worth exactly as much as the certainty that you would let it die.

## For Members: Reading and Verifying

- **Bird in the footer**: the statement stands. Click it to read the statement.
- **No bird**: the canary expired, was removed, or was never published. Open `/canary`: an expired statement is still shown, with the date it stopped being renewed. A removed statement and one that was never published look the same (*no canary*), so note for yourself that the site had one.
- **Signed statement**: do not trust the page alone. Verify the signature with the staff's public key, obtained from somewhere other than the site:

```bash
gpg --import canary-key.asc          # once, after checking the fingerprint
# save the block shown on /canary as canary.txt.asc
gpg --verify canary.txt.asc
```

Then read the dates inside the signed text: a valid signature on an old statement proves nothing about today.

## Monitoring

`GET /api/canary` returns the state as JSON, without authentication:

```json
{
  "status": "valid",
  "statement": "…",
  "publishedAt": "2026-12-19T09:11:00.000Z",
  "expiresAt": "2027-01-18T09:11:00.000Z",
  "validDays": 30
}
```

`status` is `valid`, `expired` or `none`. Point a reminder at `expiresAt` so that an expiry is never an accident. Members can watch the same endpoint from outside.

## Limits

- **The canary lives on the site.** If the server is offline, the page and the bird are unreachable, which tells members less than an expired canary would. For a signal that survives the server, publish the same signed statement in a second place you control.
- **Unsigned canaries can be renewed by anyone with admin access**, the legitimate admins or someone who took their place. Sign yours if that matters to you.
- **An expired canary can be an oversight.** Members cannot tell forgetting from silence. Keep the schedule, or expect questions.
- **It says nothing about what it does not list.** A statement about orders received by the staff does not cover the hosting provider, which may be approached without you knowing.
- On a [replicated setup](/guide/high-availability), a change reaches the other nodes within a minute.
- Publishing and removing are written to the [audit log](/guide/security#staff-audit-log).
