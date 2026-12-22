# Federation rollout and rollback

Use this procedure for the catalogue pilot. Keep a standalone installation independent by leaving partner settings empty and declining pairing requests. No database migration approves a link. The local source monitor, storage agent, archive jobs and catalogue links have separate controls.

## Compatibility

Record the build commit and immutable app and tracker image IDs on each node. A development build can have the same package version as a released tag.

| Component | Compatible configuration | If it differs |
|---|---|---|
| Standalone v2.1.0 | Original schema through 0039. The upgrade exercise preserves an account and a listing. | Upgrade before using federation. Never start that tag against an upgraded writable database. |
| Web app and SQL | This pilot uses schema through 0052 and the current `federation-hooks.sql`. The rehearsal uses PostgreSQL 16 and 17. | Keep federation disabled until migrations and triggers match on the primary. |
| Catalogue transport | Both sites require the exact `catalogue-v1` profile for signed requests and responses, including the first canary check. | A missing, different or unsupported profile fails closed. Pause the link, coordinate upgrades and verify both sides before manually reopening. |
| Earlier pilot | The rehearsal uses `4a26466` with matching hooks and `catalogue-v1`. Both builds exchange canary checks. | Both reject missing or unsupported profiles. Builds predating the artwork hooks are unsuitable for in-place rollback. |
| Rust tracker | Use the tracker from the selected build with the ordinary production features. The web app handles the catalogue. | Verify ordinary announce, scrape and local accounting before opening links. Peer exchange remains restricted to synthetic labs. |
| Optional tools | Check the [archive](./archive-storage.md) and [file preservation](./preservation.md) procedures separately. | Stop the corresponding schedules before switching releases. The federation switch cannot stop independent processes. |

The only supported transport agreement is the complete catalogue profile. The receiver checks the signed profile before accepting work. The sender checks the corresponding response proof. Versioned inventory, withdrawal epochs and grant sizes follow this profile. A new option requires explicit support on both sides. A matching profile does not grant category access, approval, storage rights, succession or peer sharing.

## Stage one capability at a time

1. **Prepare.** Save a current [backup](./backup-restore.md), verify it in isolation and keep the matching secrets separately. Record the last working images, pending withdrawals, active links, categories, local upload count, member counters and an example local listing. Use synthetic data for the first trial. Avoid keeping passkeys or raw invites in the record.
2. **Isolate.** For existing links, follow the pause procedure below. Set `FEDERATION_DISABLED=true` on all app replicas during the upgrade. On a single server use the existing installer or production Compose deployment. For [HA](./high-availability.md), drain replicas from the load balancer, update every app replica and verify the writable PostgreSQL primary. Keep one site identity and app secret across replicas. Never reuse that identity for an independent partner.
3. **Upgrade.** Run the normal application startup. It serializes schema changes, applies the guarded SQL, pushes the schema and installs hooks. A direct Drizzle push skips steps. Check the triggers below, check `/api/health`, and exercise local login, upload, download, announce and scrape with a test account. Compare the original rows. Resolve unexpected differences while isolated.
4. **Open a trial.** On compatible builds remove the environment override on the two trial sites and recreate their app processes. Leave stored links paused. Expose only the public HTTPS endpoint on TCP 443 for federation. Keep SQL, Redis, Rust control and client management ports private. [Pair one partner](./federation.md#pair-two-sites), check both fingerprints independently and verify the two canaries. [Preview](./federation-operations.md#preview-a-sharing-rule) one authorized category and set [limits](./federation-operations.md#transfer-limits) from spare capacity.
5. **Observe.** Approve precisely that export and its receiving category. Check a pending proposal, local moderation, a recipient-specific announce and a withdrawal on the receiving site. Check that an unrelated category and a rejected listing stay absent. Confirm the other site's outage leaves local announcements working. Add a second direct partner only after reviewing measured latency, queues and budgets. A third party gets no automatic rights.
6. **Keep the scope narrow.** Do not enable live cross-site peers or automatic rewards. The laboratory has no reliable per-recipient byte attribution. An archived listing alone says nothing about the presence of the files.

From the matching checkout, run the following read-only check on the primary. For HA, use `psql -X -v ON_ERROR_STOP=1 -f scripts/db-check-federation.sql` with the application database selected.

```sh
docker compose -f docker-compose.prod.yml exec -T postgres \
  sh -c 'PGPASSWORD="$APP_DB_PASSWORD" psql -X -w -v ON_ERROR_STOP=1 -U "$APP_DB_USER" -d "$POSTGRES_DB"' \
  < scripts/db-check-federation.sql
```

Require a successful command and **zero rows**. Each returned row identifies a missing trigger, one disabled for normal writes or one bound to the wrong function. Keep links closed until the matching migrations run successfully and this check is clear. It checks the bindings, not the contents of the functions.

## Pause without losing writes

For one broken link, use **Administration → Federation → Pause**. For a permanent category withdrawal, first remove that export, allow the partner to process the withdrawal and check the result. For a permanent departure use [Pause or leave](./federation-operations.md#pause-or-leave). Revoke outstanding mandates separately. An offline peer may have outstanding notices.

For a site-wide rollback, preserve the current database.

1. Stop administrative changes and independent transfer schedules. Block new federation traffic at the edge and drain the affected app processes. Apply `FEDERATION_DISABLED=true` to **every** app replica and recreate them. Changing a file alone leaves running processes unchanged. Ensure old workers are stopped. The environment override alone leaves active policies on disk.
2. From the current checkout run the pause transaction once on the writable primary. The following example uses production Compose. On HA use a direct primary connection and `psql -X -v ON_ERROR_STOP=1 -f scripts/db-pause-federation.sql` with the application schema owner. Do not run it during a panic or restore hold.

```sh
docker compose -f docker-compose.prod.yml exec -T postgres \
  sh -c 'PGPASSWORD="$APP_DB_PASSWORD" psql -X -w -v ON_ERROR_STOP=1 -U "$APP_DB_USER" -d "$POSTGRES_DB"' \
  < scripts/db-pause-federation.sql
```

3. Confirm that the transaction committed. It invalidates live leases and changes link generations. This also clears dependent peer scopes and member choices. Expired links enter quarantine. Existing quarantines and revocations stay closed. The transaction preserves listings, moderation decisions, journal entries and cursors. Repeating it on paused links changes nothing. A timeout or a missing trigger requires investigation with the override still on.
4. Verify that the following query returns zero. Check the original local rows and a write made during the pause. Confirm that remote catalogue calls are refused.

```sql
SELECT count(*) FROM federation_links
WHERE state = 'active' OR lease_token IS NOT NULL;
```

5. Redeploy a previously tested app and tracker with the **same schema and hooks**, keeping the override active. Compare `server/db/schema.ts` and `server/db/migrations` between both exact commits. Review the [rollback script](./rollback.md) for tagged releases. A guard rejects missing or changed federation SQL files. It cannot certify every other schema change. If no compatible image exists, leave the current release isolated and fix forward. Restoring a historical dump loses intervening writes.
6. Check health, local writes and ordinary tracker activity again. Keep incompatible partners paused. When matching builds are available, remove the override, recreate the processes and explicitly reapprove one link. For quarantine, perform [manual canary recovery](./federation-operations.md#canary-suspension-and-manual-recovery). Check that withdrawals arrive, unseen items enter moderation, counters remain unchanged except for known local writes, and old consent choices stay cleared.
7. For suspected key exposure, [revoke and rotate](./federation-operations.md#restore-a-backup-or-rotate-a-secret) before any reactivation. Check archive and succession identities before rotating an app secret.

## If the origin disappears

First distinguish a temporary outage from confirmed closure. Keep unrelated sites running independently. A canary interruption never grants succession rights.

- To recover the **same** site, use the [isolated private restore](./archive-storage.md#restore-one-origin). Keep old processes fenced and reconcile withdrawals before restoring service.
- To build **two independent successors**, start with [manual catalogue succession](./federation-operations.md#manual-catalogue-succession). B and C need previously verified mandates and matching copies. Independently confirm closure and wait for both deadlines. Prepare fresh identities on D and E. Compare the ordered lists of recipients and authorized hashes before both custodians sign. Transfer recipient-specific batches and compare every hash and revision on each recipient. Apply withdrawals on both, moderate locally, create fresh accounts and verify that personal announce URLs belong to the correct site. Never copy A's user database to either successor.
- For payloads, follow the [separate file restoration procedure](./preservation.md#check-recover-and-retire). Record missing data and contact willing seeders through local reseed requests. Match the bytes before any release.

## Independent operator exercise

Give the second operator this guide and the exact Git revision. Use a fresh checkout on an isolated machine. No credentials, database dump or running Trackarr site are needed. Keep the exercise separate from any real incident. A successful automated run alone cannot establish that another operator can follow the guide.

For an unpublished revision the maintainer can export just the tracked files. Share the expected revision and SHA-256 through a trusted channel. The archive is sufficient for the handover. The separate upgrade tests require Git history.

```sh
rev=$(git rev-parse HEAD)
mkdir -p e2e-results/federation
git archive --format=tar.gz --prefix="trackarr-$rev/" -o "e2e-results/federation/trackarr-$rev.tar.gz" "$rev"
openssl dgst -sha256 "e2e-results/federation/trackarr-$rev.tar.gz"
```

1. Verify the archive digest before extracting into an empty directory, or verify `git rev-parse HEAD` and a clean `git status --short` in a checkout. Copy `tests/federation/v1/record.md` outside the source tree. Use Bash, OpenSSL, Docker Engine with Linux containers, Node 26, npm and Rust with Cargo (CI uses Rust 1.95). From the source root, record versions and prepare the exercise. Stop on any error.

```sh
node --version
npm --version
rustc --version
docker --version
npm ci
cargo fetch --manifest-path tracker/Cargo.toml --locked
docker pull postgres:17-alpine
docker pull redis:7-alpine
docker image inspect --format '{{.Id}}' postgres:17-alpine redis:7-alpine
npm run build
```

2. From the repository root run `bash tests/federation/v1/run.sh --handover`. Require exit code zero and five distinct release messages for A through E. Keep the new directory printed after `Handover evidence checked`. Each attempt creates a separate directory under `e2e-results/federation/handover/`. Never combine files from different runs.
3. Replace `run-XXXXXX` below with the printed name. Recheck the evidence offline after the clusters have stopped.

```sh
node --import tsx tests/federation/v1/check.ts e2e-results/federation/handover/run-XXXXXX
```

4. Compare the four printed revisions with both `D.objects` and `E.objects` in `results.json`. Check the expected hashes in `manifest.json`. The withdrawn and out-of-scope hashes must be absent. The reduced set on E and the interrupted delivery on D must have exactly two items each. The final sets must have four each. No imported accounts or calls to A are allowed. The local test accounts must observe one seeder and zero leechers on D, zero seeders and one leecher on E.
5. Record the operator, date, revision, commands, exit codes, two counts, four revisions, elapsed time, release messages and any assistance or undocumented steps. Keep the three JSON files together. Record a failure for missing evidence, unexpected contact, mismatch, cleanup failure or a step requiring undocumented assistance. Correct the procedure before a fresh independent attempt.

The [five-site exercise](./federation-lab.md#rehearse-a-complete-handover) simulates the waiting period. The receipt binds the results to the cleanup recorded by the local runner. It detects mixed or incomplete output and cannot authenticate the operator or prove real-world closure. File recovery and a production handover require separate checks.

## Rehearse and record

Use a disposable checkout with full Git history, locked dependencies and cached Docker images. No production credentials are required.

```sh
npm ci
npm test -- run
npm run build
docker pull postgres:16-alpine
docker pull postgres:17-alpine
docker pull redis:7-alpine
LAB_POSTGRES_MAJOR=16 bash tests/federation/lab.sh --release
bash tests/federation/lab.sh --release
bash tests/federation/lab.sh --succession
LAB_RELEASE=1 bash tests/federation/v1/run.sh
```

The two short CI cases start with the pinned v2.1.0 schema, apply migrations twice with a limited role, interrupt an import during local writes and verify catch-up. For the extended HTTP test, run `bash tests/federation/release-build.sh` with the previous pilot commit in local history, then run its printed command. The script checks the schema and lockfile before building. It uses a separate directory under `e2e-results/federation/release/`. Keep this baseline pinned until a new compatible binary has been reviewed.

The five-site run requires the [handover prerequisites](./federation-lab.md#rehearse-a-complete-handover), including cached Rust dependencies. A manual CI run also exercises capacity, local monitoring and file recovery. Separately schedule the [browser and client exercises](./federation-lab.md#local-verification), private archive recovery, load tests and a handover led by a second operator. Never substitute simulated waiting time or local throughput for a production recovery objective.

Record both builds, database and tracker versions, profile, cutover time, queue depth, emitted and received bytes, disk usage, latency, baseline noise, excluded objects, last verified revision per recipient, incidents, rollback outcome, remaining limits, owner and next rehearsal date. Keep the report and redacted evidence in the ignored results directory.
