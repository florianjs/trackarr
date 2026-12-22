# Sign and verify a canary

A signature lets readers check which key signed a [warrant canary](./warrant-canary.md) and whether its text changed. Readers still need to check the dates and decide whether they trust the author. Trackarr displays the text without verifying the signature.

## Sign as an administrator

Prepare the key once on your own computer.

```bash
# Create a key (keep the private key off the server, and back it up)
gpg --full-generate-key

# Export the public key and note its fingerprint
gpg --armor --export you@example.org > canary-key.asc
gpg --fingerprint you@example.org
```

Publish the public key and its fingerprint **somewhere other than the site**: a profile on another platform, a key server, the forum signature of a staff member on another community. A key that only the site vouches for can be replaced by whoever controls the site.

Write your statement in `canary.txt`. Include two details in the text **before** signing.

- **the date**, and the date by which the next one is due
- **a reference to a recent event**: a headline of the day, or the hash of the latest Bitcoin block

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

The example above is abbreviated. Sign your own text on your computer and open the resulting `canary.txt.asc` file.

```bash
gpg --clearsign canary.txt
```

Paste the **whole block**, from `-----BEGIN PGP SIGNED MESSAGE-----` to `-----END PGP SIGNATURE-----`. Keep the signed text intact.

## Verify as a reader

Obtain the public key independently. Compare its fingerprint with the one you already trust, then save the complete signed statement from `/canary`.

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
