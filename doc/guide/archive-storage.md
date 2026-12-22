# Private archive pilot

This operator tool tests whether the owner of one site can retrieve a private backup after losing the server. It is experimental and disabled by default. Keep normal [local backups](./backup-restore.md) and an independent offline copy. No public API or federation invitation enables storage.

## Try it with synthetic data

Run `bash tests/federation/archives/run.sh` from the repository root. Docker downloads the Debian packages during the build. The exercise runs with external networking disabled. Two SSH accounts each store a complete copy. The harness replaces Compose commands with local PostgreSQL and tar commands inside the disposable container. It uses the actual backup and restore scripts, deletes the synthetic origin and checks both copies in a fresh PostgreSQL cluster.

Run `bash tests/federation/v1/run.sh --consent` separately to test the real database clearance checks. The archive exercise substitutes a local switch for that check. These tests cover the storage protocol and SQL recovery. Signing in to a restored application, reconciling federation history and restarting the tracker belong to the next rehearsal.

## Inventory the origin

- The single-server Compose dump includes accounts, passkeys, login verifiers, ratios, forum, torrents, settings, imported images and sealed pairing credentials. The pilot requires a populated users table and a torrents table.
- The encrypted configuration copy includes the actual contents of the root `.env`. Preserve `IP_HASH_SECRET` and the application secret separately. In this deployment `NUXT_SESSION_SECRET` supplies `NUXT_APP_SECRET`. An external secret file referenced by path, including `FEDERATION_PEERS_FILE`, needs independent offline storage. Keep DNS, TLS recovery, HA configuration and host credentials in the operator's recovery plan.
- Set `uploads` to true for remaining legacy files in the app uploads volume. Images already imported into PostgreSQL travel in the dump. Keep hosted archives in a separate account and directory outside the checkout, web root, uploads mount, database volumes and local backup jobs. Never mount that directory in the application.
- The package excludes the file payloads shared by members, Redis, live swarm snapshots and pending accounting changes. The backup script targets a single-server install. Replicated deployments need a separate primary backup procedure. Avoid configuration changes and legacy file writes during capture. These three inputs are collected sequentially.

## Prepare independent credentials

Use a test installation with Python 3.11 or later on Unix, OpenSSH with SSH signatures, age, the project dependencies and the standard backup prerequisites. Use absolute paths in configuration. Give each data directory mode 0700 and ownership by the process using it. Keep the executable, contract, signer file and approval command under separate administrative control.

1. On a recovery machine generate a dedicated [age identity](https://github.com/FiloSottile/age#usage). Record the public recipient on A. Keep the age secret off A and both stores. Use a single native `age1…` recipient for this pilot.
2. On A create a separate Ed25519 signing key for archive indexes. Keep a trusted [allowed signers file](https://man.openbsd.org/ssh-keygen#ALLOWED_SIGNERS) containing `trackarr ssh-ed25519 PUBLIC_KEY_BASE64` at each store, on A and with the recovery kit. Distribute only the public signing key.
3. For each store provision two different SSH keys. A holds the deposit key. Only the recovery operator holds the retrieval key. Pin the store's SSH host key out of band in each SSH configuration. Preserve a reachable address independent of A's domain, the trusted host keys, the retrieval SSH config, recovery script, age identity, allowed signers and generation IDs offline.
4. Use one dedicated account and one private root per agreement. Configure the two public keys as [restricted forced commands](https://man.openbsd.org/sshd.8#AUTHORIZED_KEYS_FILE_FORMAT) in an administrator-controlled authorized keys file. Disable alternative logins for that account. The same command must not be selectable by the client.

```text
restrict,command="/usr/bin/python3 -I /opt/trackarr/scripts/archive.py serve /etc/archive/a.json write" ssh-ed25519 DEPOSIT_PUBLIC_KEY
restrict,command="/usr/bin/python3 -I /opt/trackarr/scripts/archive.py serve /etc/archive/a.json read" ssh-ed25519 RETRIEVAL_PUBLIC_KEY
```

The two SSH configurations can use the same host alias but must select their respective identity files. Use `HostName`, `User`, `IdentityFile` and `UserKnownHostsFile` in each entry. The client requests strict host checking and disables forwarding. Keep the offline config independent of A's filesystem.

## Authorize deposits on both sites

On **each** site, have the administrator bind a local clearance command to the intended link ID and its current generation. The command should run the following check in the site's trusted application environment, including `DATABASE_URL`, `FEDERATION_DISABLED` and `TRACKARR_DEMO`. Use a fixed, narrowly authorized wrapper so the storage account never receives database credentials. Do not grant the SSH account permission to run arbitrary commands as the application.

```bash
/opt/trackarr/node_modules/.bin/tsx /opt/trackarr/scripts/archive-clearance.ts LINK_ID GENERATION_UUID
```

The tool runs the configured argument array directly. A zero exit permits one operation. Missing clearance, panic, a disabled federation, an expired or missing canary, a quarantined link and a changed generation block further writes. An operation already in flight can finish. A manual link reset needs a fresh binding. Use a dedicated test agreement and verify rejection before granting storage.

An example store contract follows. Times are Unix seconds. Replace the closed write deadline with an agreed future deadline to open a deposit. The example reserves 20 GiB across at most three pending or complete generations, protects completed generations for at least 14 days and expires idle fragments after one day.

```json
{
  "root": "/srv/private-archives/a",
  "signers": "/etc/archive/a.signers",
  "clearance": ["/usr/local/libexec/check-deposit-from-a"],
  "quotaBytes": 21474836480,
  "versions": 3,
  "retainSeconds": 1209600,
  "partialSeconds": 86400,
  "bytesPerSecond": 2097152,
  "burstBytes": 8388608,
  "writeUntil": 0,
  "release": null,
  "releaseUntil": 0
}
```

The allowance is per root. Each agreement shares one persisted byte budget across accepted data blocks and index transfers in both directions. It excludes rejected traffic, SSH overhead and filesystem overhead. Use network and disk limits on the host as well. A burst must hold at least one 4 MiB block. If the budget runs out, wait for it to refill and retry the same generation. Allow enough space for a new generation before rotating the old one.

## Capture and deposit

A's example configuration uses distinct clearance commands for B and C.

```json
{
  "root": "/var/lib/trackarr-outgoing",
  "recipient": "REPLACE_WITH_OWNER_AGE_PUBLIC_KEY",
  "signingKey": "/etc/archive/sign",
  "signers": "/etc/archive/owner.signers",
  "uploads": true,
  "targets": {
    "b": {"host": "b", "sshConfig": "/etc/archive/ssh", "clearance": ["/usr/local/libexec/check-b"]},
    "c": {"host": "c", "sshConfig": "/etc/archive/ssh", "clearance": ["/usr/local/libexec/check-c"]}
  }
}
```

```bash
id=$(python3 -I scripts/archive.py pack /etc/archive/origin.json) || exit 1
python3 -I scripts/archive.py send /etc/archive/origin.json "$id" b
python3 -I scripts/archive.py send /etc/archive/origin.json "$id" c
```

Record the ID offline and check each exit status separately. Repeat `send` with that ID after interruption. A new `pack` creates a different generation. The local outgoing directory needs room for encrypted components and their assembled payload during packing. It has no automatic rotation.

The owner signs an index covering a random generation ID, total length and ordered SHA-256 digests of the ciphertext blocks. The store can observe sizes, timing and repeated identifiers. The encrypted manifest holds the component names, encrypted lengths and digests, app version, highest migration filename in the checkout, PostgreSQL version and dump tool version. The migration filename describes the checkout. It cannot certify which migrations ran. Full decryption is tested with the offline identity during recovery. The pilot caps one generation at 64 GiB.

## Recover after losing A

Keep the replacement system isolated. Confirm that the old installation cannot serve members. The custodian independently verifies the recovery request and manually sets `release` to the exact generation ID and `releaseUntil` to a short future deadline. This read-only procedure works with the deposit link closed and never resumes federation. Close the release immediately after retrieval.

```json
{
  "root": "/recovery/private",
  "host": "b",
  "sshConfig": "/recovery/ssh",
  "signers": "/recovery/owner.signers",
  "maxBytes": 21474836480
}
```

```bash
python3 -I scripts/archive.py recover /recovery/b.json "$id" /recovery/owner.agekey
```

Use a fresh destination for each check. Recovery checks the signature, block sequence, manifest, every encrypted component and the age identity before publishing the directory. It leaves the original encrypted files and a private readable manifest. On interruption the hidden `.<id>.partial` directory retains the signed index and encrypted blocks. Retry from C with the same ID and private root if B cannot supply a valid set. The client requests fresh read permission, pins the identical signed index, checks cached blocks again and retrieves only missing or damaged blocks. Allow disk space for both the encrypted cache and the recovered files. Remove abandoned partial directories locally when no recovery is running. Losing the age identity prevents decryption. Keep the catalogue-only succession procedure available independently.

Use [restore verification](./backup-restore.md) on an isolated stack. Keep outgoing federation disabled, avoid restoring stale credentials into a running service and reconcile withdrawals, canary state and member choices before considering any reconnection.

## Close or rotate storage

Set `writeUntil` to zero and revoke the deposit key to stop additional deposits. Retain the agreed recovery process. Run the following locally as the storage user. Neither SSH role can invoke maintenance.

```bash
python3 -I scripts/archive.py clean /etc/archive/a.json
python3 -I scripts/archive.py prune /etc/archive/a.json "$old_id"
```

Cleanup removes expired partial uploads. Pruning requires elapsed retention and a newer complete generation whose signed index and stored blocks verify. A full store refuses a new reservation. The script does not check whether the owner still holds the decryption key or whether a second host remains healthy. Rehearse retrieval before pruning. An administrator with filesystem control can still remove a copy, so keep independent backups.

## Restore one origin

Use this procedure for the original owner's private database. Catalogue successors have a separate [handover procedure](./federation-lab.md#rehearse-a-complete-handover). Never give them the database, SSH recovery key or age identity.

### Prepare an isolated replacement

1. Fence every old app replica, tracker, worker, database writer and backup sender. Confirm they cannot answer requests or write to the replacement. Do not change public DNS while the old installation could still serve members. If you cannot establish exclusive control, keep the replacement offline.
2. Use a disposable network without public listeners or external routes. The restore flag controls application startup and database state. You must provide the network isolation. Use a fresh Redis namespace and an empty tracker volume. Keep the old snapshot, caches and credentials out of the replacement.
3. Choose a generation whose signed index matches at both custodians. Keep the original encrypted set offline as evidence. Run recovery using the trusted signer file. If the identity is missing, private recovery stops. The authorized catalogue may still be recovered independently.
4. Prepare an installation matching the captured app and schema. Use the replacement database credentials. Recover required configuration values from the same generation. Set `FEDERATION_DISABLED=true` on all replicas. Remove old manual partner configuration and disable previous SSH deposit contracts. Start PostgreSQL alone.
5. Check the encrypted files. Include `--uploads` in the verification only when the manifest lists that component. Inspect legacy archive paths and restore approved files separately into an empty, isolated volume.

```bash
sudo ./scripts/restore.sh --verify "$dump" --identity "$identity" --uploads "$uploads"
sudo ./scripts/restore.sh --isolated "$dump" --identity "$identity"
```

The second command replaces the target database after confirmation and the safety backup. It transfers ownership to the configured application role and leaves the web app and tracker stopped. It requires the complete federation schema for a federated backup. Stop on any error. Never start a partially restored database.

### Review before serving members

The restore generates a new hold ID, invalidates sessions and clears live peer counts. It removes the former canary, cached pairing credentials, invitations, signing identity, permissions, member choices, queued transmissions and obsolete cursors. It revokes links with new generations, hides imported and held torrents, and preserves historical decisions and withdrawals for review. A normal invocation also applies isolation when federation or succession records are present. A standalone database without those records keeps its ordinary startup behavior.

Obtain the hold ID from the isolated database with `SELECT value FROM settings WHERE key='federation_restore_hold'`. Gather withdrawals, link revocations and succession decisions issued since the backup from independently authenticated records and partner operators. Check signatures and authorship separately. Reconcile account suspensions, passkey rotations and local moderation changes against independent records as well. If a decision is missing or contested, keep the relevant service offline.

Prepare a private JSON inventory. Replace the illustrative fields with the exact hold ID, withdrawn info hashes, revoked local link IDs and SHA-256 digests of the verified succession documents. Keep the documents separately. Use empty arrays only for categories checked and found empty.

```json
{
  "hold": "CURRENT_HOLD_UUID",
  "withdrawn": ["40_LOWERCASE_HEX_DIGITS"],
  "revoked": ["64_LOWERCASE_HEX_DIGITS"],
  "succession": ["64_LOWERCASE_HEX_DIGITS"]
}
```

With a local PostgreSQL client already configured for the isolated database, run the following in a private shell.

```bash
TRACKARR_RECOVERY_REVIEW="$(cat /recovery/review.json)" \
  psql -X -f scripts/db-review-recovery.sql
```

The transaction rejects a different restore ID. It hides matching withdrawn publications, including local uploads, and records the reviewed identifiers once. It cannot grant permissions, verify the external documents, import a partner's decision as a local signature or remove the hold. A later notice can only add restrictions. Restoring an older dump requires a new review.

Start one app and tracker within the isolated network. Verify an existing member login, rejection of the old session, passkey, accounting history, images, local catalogue, blocked imports, announce and scrape. Check that the old instance remains fenced. Compare the last persisted event in the dump with later committed events and unflushed tracker credit. Live peers return as clients announce again. A restored balance cannot establish who received a transfer.

Keep the site independent during review. A database hold also blocks federation transactions and deposit clearance. If the original authority is retired or a successor has already taken over, resolve that conflict before reopening. After explicit operator approval and a completed review, remove only the matching `federation_restore_hold` row in the isolated database and restart all app replicas. Keep federation disabled until a fresh canary, new keys, new manual pairings and new member choices are appropriate. Old authorizations must never be copied back.

### Repeat the full rehearsal

Run these commands from the repository root with the project dependencies and Docker available. The builds can download dependencies. The final exercise runs with networking disabled apart from loopback.

```bash
npm run build
docker build -t trackarr-archive-lab:v3 - < tests/federation/archives/Dockerfile
docker build -t trackarr-restore-tracker:lab tracker
docker build -t trackarr-restore:lab - < tests/federation/restore/Dockerfile
bash tests/federation/v1/run.sh --restore
bash tests/federation/v1/run.sh --consent
```

The first harness builds a fresh schema from the repository using the local PostgreSQL 17 Alpine image. It runs the built Nuxt server, standard Rust tracker, PostgreSQL, Redis and two restricted SSH accounts. A test adapter maps the backup and restore scripts' Compose calls to local commands inside the disposable container. The second harness checks the database hold with a valid agreement. Neither test performs a public cutover.
