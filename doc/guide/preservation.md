# Preserving complete files (local pilot)

Use this pilot for files you have explicit permission to copy, store and restore. A catalogue agreement alone grants none of these permissions. Select a fragile listing under **Administration → Fragile swarms** while someone still has all the files. Record who authorized each volume, how long the copy may stay and which destinations may receive it.

The agent is a separate command run by a trusted operator. It reads completed tasks from a local qBittorrent 5 instance. It never adds, starts, removes or announces a torrent. It works with mounted volumes, including dedicated mounts from consenting hosts. The operator supplies the mounts and controls their access. The tracker stores no payload in its database. This pilot neither provisions remote machines nor enrolls partners automatically.

## Prepare a private pool

1. Use a separate unprivileged account, a local control directory outside the web root and repository, and one exclusive writable directory per volume. Keep the control directory, the original library and all destinations separate. Use canonical absolute paths without symlinks. Do not allow other writers. The filesystem must provide stable device and inode numbers and exclusive file creation. Keep an independent protected backup of the control directory. Its inventory includes private paths.
2. On each mounted volume, create a regular file named `.trackarr-volume` containing its exact ID, such as `west`. Create this marker on the actual volume so an unmounted directory fails the check. Assign honest host and failure domain IDs. Two directories on one server or machines dependent on one storage array cannot establish independence.
3. Put the reviewed private v1 metadata at `CONTROL/<40-lowercase-hex-info-hash>.torrent`. Prefer an export stripped of personal announce URLs. The agent checks the original info hash, file layout, sizes and piece hashes. Make the same completed task available in qBittorrent without renaming or skipping files. Its save path must match `library`. Keep `QBITTORRENT_USERNAME` and `QBITTORRENT_PASSWORD` in the operator's process environment. The default `QBITTORRENT_URL` is `http://127.0.0.1:8080`. Only loopback IPs are accepted.
4. Save the reviewed policy as `CONTROL/policy.json`. Replace the illustrative hash, dates, paths and budgets. Use atomic file replacement when changing the policy.

```json
{
  "offers": [
    {
      "id": "west", "host": "box-b", "domain": "site-west", "root": "/mnt/west",
      "quota": 10737418240, "rate": 2097152, "hours": [1, 2, 3, 4],
      "until": "2027-06-01T00:00:00Z"
    },
    {
      "id": "east", "host": "box-c", "domain": "site-east", "root": "/mnt/east",
      "quota": 5368709120, "rate": 1048576, "hours": [1, 2, 3, 4],
      "until": "2027-06-01T00:00:00Z"
    }
  ],
  "receivers": [
    { "id": "d", "root": "/mnt/restore-d", "quota": 5368709120, "rate": 1048576 },
    { "id": "e", "root": "/mnt/restore-e", "quota": 5368709120, "rate": 1048576 }
  ],
  "items": [
    {
      "hash": "0123456789abcdef0123456789abcdef01234567",
      "target": 2, "allowed": ["west", "east"],
      "library": "/srv/complete", "restoreTo": ["d", "e"]
    }
  ]
}
```

Each offer has an absolute end date and a list of permitted UTC hours. Use a target of 1–8. Reserve quota in logical bytes, with extra physical space for filesystem overhead. New writes require available space of at least 120% of the payload. Rates are payload bytes per second per volume, with a minimum of 1,024. Pick limits that leave room for filesystem and transport overhead. The single writer uses the lower rate of the two ends and also paces verification reads. Share one pool and writer lock across all offers. Never start multiple control directories for the same storage.

## Check, recover and retire

Run from the source checkout with project dependencies installed. Assign the actual reviewed info hash to `HASH`.

```sh
CONTROL=/srv/trackarr-preservation
HASH=0123456789abcdef0123456789abcdef01234567
node_modules/.bin/tsx tools/preservation/main.ts "$CONTROL" inventory
node_modules/.bin/tsx tools/preservation/main.ts "$CONTROL" sync
node_modules/.bin/tsx tools/preservation/main.ts "$CONTROL" check
```

Schedule `sync` once a minute with a single local scheduler. It reserves full sizes before writing to fresh private directories, checks pieces across file boundaries and reads the destination back. It also fills missing slots and repeats checks after 12 hours. `check` forces a full check and can also allocate copies. Review `history.jsonl`, inventory and exit status after each run. A locked pool refuses a second writer. If the process crashes, stop scheduling, verify the recorded PID is gone and reconcile reservations, partial files and the inventory before manually clearing `writer.lock`. Never delete an unknown file based on its directory name.

After losing the original source, remove the item's `library` setting and keep the metadata. During an open window, restore into approved receiver volumes. Confirm continuing permission separately for each destination. Restoring needs neither qBittorrent nor a live original tracker.

```sh
node_modules/.bin/tsx tools/preservation/main.ts "$CONTROL" restore "$HASH" d
node_modules/.bin/tsx tools/preservation/main.ts "$CONTROL" restore "$HASH" e
```

Each destination receives the original layout under a fresh `copy-<uuid>` directory listed in the private inventory file. A successful restore requires another complete readback. Receiver exports do not count toward the custody target. A failed or offline volume requires investigation. An item without a configured library, any remaining plausible copy or a receiver export is reported as `unrecoverable` within this pool. A disconnected host leaves availability uncertain. Review a restored copy before any manual reseeding or delivery.

For planned retirement, set `draining` to true on the old offer. Add a replacement to the approved set, run `sync` and inspect the inventory. During the authorized window, run `release "$HASH" west` using the same command prefix. Release rechecks the replacement target before deleting the old managed files. Expiry closes access and does not erase stored bytes.

For **immediate withdrawal**, run the following command and repeat if any volume is unavailable or the writer is busy.

```sh
node_modules/.bin/tsx tools/preservation/main.ts "$CONTROL" withdraw "$HASH"
```

The command creates a lasting local block even if the writer is busy. It removes recorded files, including managed receiver exports, without waiting for replacement. Offline removals remain pending. A concurrent transfer checks for policy changes and blocks between chunks. The command leaves the original library, unknown files, metadata and empty directories alone. There is no automatic connection to web moderation, partner canaries or external copies. The operator must relay prohibitions immediately and ensure any other distribution stops. For rollback, stop the scheduler, inspect inventory, remove the dashboard integration and keep the control records for outstanding withdrawals.

## Optional admin display

Expose only the control directory's `status/` subdirectory to the app through a read-only mount. For example, mount it at `/run/trackarr-preservation` and set `TRACKARR_PRESERVATION_REPORT=/run/trackarr-preservation/report.json` in the app environment. The app must have read permission. Mount the directory so atomic file replacements are visible. Never mount the control directory itself, the volumes or the client credentials in the app.

Open **Administration → Fragile swarms → Preservation volumes**. The report is a local operator assertion. It contains volume aliases, budgets, states, hashes, sizes and check times. The app rejects stale reports after 150 seconds, including during long runs, and expires checks after at most 24 hours. An import still needs an eligible source link. No proof is transmitted to a partner. The pilot cannot verify physical independence beyond the operator's declarations.

Rehearse with synthetic files in an isolated Docker container using `bash tests/federation/preservation/run.sh`. The rehearsal uses a real client and separate directories to simulate storage loss.
