# Catalogue federation (pilot)

Before upgrading an existing pair, follow the [rollout and rollback procedure](./federation-release.md). Both sites must support the same authenticated catalogue profile.

Trackarr runs independently by default. A site can share selected categories with one or several other sites. Pairing A with B and C gives B and C no access to each other. Each site keeps its database, moderation, accounts, passkeys, ratios, tracker and traffic.

The pilot exchanges **private v1 torrent metadata**. A receiving moderator reviews each new proposal. Members get their own site's announce URL. A copied listing can have zero local seeders even when the source has active peers. Media files, peers, comments, artwork and editorial descriptions stay outside the catalogue exchange. Administrators can separately [seal local images for storage](#include-local-images). To start seeding a local copy, see [Cross-seed and recovery](./cross-seed.md).

## Pair two sites

1. Choose a trusted operator. Review the categories and the names of files inside the torrents. Sharing exposes the info hash, file names and paths, sizes, piece hashes and any permitted source tag. Only share content you are authorized to distribute. Use a small dedicated category for the first trial.
2. Both sites need HTTPS on port 443, valid certificates for their web domains, synchronized clocks and a known public IPv4 address. Route POST requests to `/api/federation/catalog` with the original content length. Keep internal service ports private.
3. On both sites, open **Administration → Federation → Add a partner**. Confirm your own public web domain, enter the other site's domain and pin its IPv4 address. Use bare hostnames. For example, A enters `a.example.org`, `b.example.org` and B's address. B enters the domains in reverse order and A's address. Click **Create code** on each site.
4. Send both codes **before** either side confirms. Check the two domains and exchange the five groups of fingerprint characters over a separate trusted channel, such as a call with the other operator. Anyone with the code can compute its fingerprint. Receiving both in the same message gives no independent verification.
5. On each site paste the other operator's code and fingerprint and click **Verify and pair**. Both codes must be less than 15 minutes old. Each can be consumed only once at its intended site. Confirmation removes the local invitation. If only one side finishes before expiry, remove that incomplete link and start over on both sides.
6. Each site now shows **Awaiting approval**. No categories have been selected and no data has been sent. Follow the authorization steps below. Repeat with each partner, up to eight, counting pending invitations and manual configurations.

### Renew a certificate or change operators

For a routine HTTPS renewal, keep the same hostname, verified address and pairing. A new valid certificate and server key can be used on the next connection. An expired certificate or a hostname mismatch blocks the exchange. If a canary check has already put a link in quarantine, review the incident and resume it manually.

If the domain or operator changes, revoke the existing link. Contact the operator through a channel you already trust and verify the new domain and address. Create fresh codes on both sides, compare fingerprints independently and approve the categories again. With manual configuration, replace the shared key on both sides. A certificate alone cannot establish that the same person still runs a site. Report any suspected transfer of the old credentials to your partners.

### Manual alternative

Keep using the following method for operator-provisioned deployments. Choose one method per partner.

1. On one operator's machine run `openssl rand -hex 32`. Transfer the resulting pair key privately to the second operator and independently verify the intended domains. Generate a different key for every pair. Never use a member's passkey or any internal service secret.
2. On **each site**, add the other site's web hostname, pinned public IPv4 address and the shared key to the application environment. Replace the documentation addresses and placeholder below. The destination must serve HTTPS on port 443 with a valid certificate for the configured hostname. The web server must forward POST requests to `/api/federation/catalog`. Keep the Rust internal port private.

```dotenv
# A's .env
FEDERATION_PEERS=b.example.org@203.0.113.8@<pair-key-ab>
```

```dotenv
# B's .env
FEDERATION_PEERS=a.example.org@203.0.113.9@<pair-key-ab>
```

3. Recreate the application service to load environment changes. With the production Compose setup use `docker compose -f docker-compose.prod.yml up -d app`. Use the same configuration on all replicas of one site. Demo mode disables federation.

### Authorize and check the first transfer

Both operators must publish a current [warrant canary](./warrant-canary.md) in **Administration → Security** before enabling transfers. An independent site may leave it absent. Upgrade both sites together. A partner running an older protocol cannot confirm its status.

1. On A, open **Administration → Federation**, check the exact categories to offer and enable sharing. Each subcategory has its own checkbox. Leave receiving off for one-way export. On B, select a destination category for incoming proposals and enable sharing. Both sites can send and receive. The controls show local authorization, not a guarantee of partner availability.
2. Approve a synthetic private v1 upload on A. Allow at least one 30-second scan interval. Refresh B's panel and inspect the local moderation queue. Approve one sample and compare the info hash and the personalized announce on B. A member must never need A's passkey.
3. Each additional link requires its own local approval. Do not put an independent partner into `TRACKER_BACKUP_HTTP_URLS`, which is for replicas of the same installation.

If a tracker disappears, follow [announce continuity](./high-availability.md#announce-continuity) for the original installation or [member migration](./cross-seed.md#my-old-tracker-is-gone) for a successor. Pairing never schedules automatic failover between independent communities.

## Monitor fragile swarms

Open **Administration → Fragile swarms → Start monitoring**. Monitoring is off by default and works on an independent site. The chart records the first local reading in each UTC hour for up to 24 hours. An unknown interval means that a reading was unavailable. Zero means the tracker reported no complete source. A completion date marks an observed increase in the counter. Several seeders on one site still count as one observed site.

Select **Confirmed alerts** to find torrents with at most one seeder in three consecutive hourly readings. **Post a 24-hour request** puts a link in **Torrents → Reseed requests** for signed-in members. Members who already have the files can [verify and resume seeding](./cross-seed.md). The catalogue shows up to 20 recent requests. No direct messages, rewards or partner requests are sent. Posting again while a request is live keeps its original deadline. Use **Remove request** to end it early. Two consecutive readings with at least two seeders clear the alert and its request.

Use **Pause monitoring** before maintenance. Restarting monitoring requires fresh observations. Tracker warm-up, a restart or stale statistics interrupt confirmation. The tracker needs recent announces to publish statistics. A quiet site can remain in the waiting state. For an imported listing, the source link also needs a valid canary and successful synchronization in the last five minutes.

The tracker reads local aggregate counters. A complete announce, an archived torrent and a catalogue receipt each leave the **Verified copies** count at zero. The optional [preservation agent](./preservation.md) can report independent copies after checking every piece and reading the complete files back from storage.

## Try the peer consent controls

Only administrators can view offers and join this local trial. It collects choices only. It never exchanges member IP addresses or changes tracker replies. Live exchange would require a new notice and another explicit opt-in. Catalogue sharing continues to work independently.

Before joining, read **How this could affect your ratio**. If live sharing becomes available, uploads may earn no credit when only a partner has downloaders. Downloads count locally unless freeleech applies. See [Partner transfers and ratios](./anti-cheat.md#partner-transfers-and-ratios).

1. An administrator opens **Administration → Federation → Partner peers · trial** after pairing, saving a category and verifying both canaries. Select a saved export or receiving category for the named partner and choose **Offer to administrators**. This creates a separate offer for this link and category. Nobody is enrolled.
2. Administrators can open **Edit profile → Partner peers · trial → Review terms** to see the domain, category, proposed data and limits. **Join local trial** saves the choice immediately, independently of profile edits. The trial permits one direct partner per category. A third site needs a separate choice. Uploading, downloading, joining a site or moderating a category grants no consent.
3. **Withdraw consent** removes the choice. Consent expires after 30 days without automatic renewal. A demoted administrator can still withdraw their own saved choice with its identifier. The withdrawal response contains no offers. To switch partners, withdraw first. A passkey change, ban, account hold, pending payment or role group change clears the affected member's choices. Pausing, replacing or changing a link, including a canary suspension, removes the offers and choices for that link. Renaming or moving a category resets its offers, including descendants.
4. To end an offer for everyone, choose **Remove offer** on the federation page. Reopening it creates a fresh identifier. An earlier choice cannot authorize the new offer.

Trackarr stores a local account reference, offer reference, notice version and timestamps. Administrators can manage offers without seeing a membership list in that interface. The protocol does not accept a peer payload on the catalogue channel.

The test checks both endpoints independently. A locally accepted announce, an active unrestricted account, a current choice, the exact approved hash, direct catalogue provenance and current canaries are required. The simulated decision expires within 30 seconds or earlier if the choice or either canary expires. A seed does not need another seed. The test exercises this policy outside the announce path. It provides no remote discovery or peer cache in the Rust tracker yet.

Read the [privacy limitations](./threat-model.md#partner-peer-discovery) before offering this trial.

## Preview a sharing rule

In **Administration → Federation**, select the categories you want to offer a partner. **Sharing preview** compares this draft with the saved selection. Adding or removing a category changes the candidate count immediately. Selecting a parent does not select its children.

- **Listings to check** counts active, approved local uploads with 1 byte to 5 MiB of stored torrent metadata. Separate counters cover excluded listings and missing, empty or oversized metadata. The initial size estimate includes fields that will be stripped.
- **Check locally** runs the export checks without saving the draft or contacting the partner. Each request examines up to 64 candidates and 5 MiB of stored metadata. Use **Check next batch** until the report is complete. For each category, review the number and cleaned size of valid copies, incompatible torrents and potentially sensitive source tags. Changing the selection clears the report.
- The planning estimate assumes a full import. It uses the larger of the batch counts implied by eight items or 5 MiB per pass, with a 30-second interval between passes. It excludes review, network latency, retries and queue limits. The suggested space includes a 25% allowance on metadata, 4 KiB per listing for rows and indexes, and one temporary 5 MiB batch. Check actual free space on the receiving site separately. Allow additional room for database logs and backups.
- With the saved categories of an active link, the first local check also compares eligible hashes with the local outgoing journal. It reports additions and removals a repair would make, even when the totals happen to match. It does not write changes or contact the partner. The check has a three-second SQL statement limit on large catalogues.
- Counts reflect local data at the time of each request. Refresh and rerun if the catalogue changes. The report cannot predict remote duplicates, moderation decisions or disk usage. After activation, a partner can see candidate info hashes in inventory even when the subsequent copy check rejects the metadata. Leave a category unchecked if its hashes must remain private.

Before disabling reception or removing a partner, review how many active imports would lose their last available source. This includes pending proposals. A listing with another available source stays active. The estimate for returning to independent mode counts each affected import once across all links. Pausing a link keeps its copies.

## Installing or upgrading the catalogue journal

Upgrade both partners before relying on withdrawal detection. Pause the link first. Run the normal application startup or `npm run db:push` on each site. This installs the journal tables and then the PostgreSQL triggers, including on a fresh database. Running Drizzle directly skips the trigger installation. A newer receiver requires versioned responses and will stop importing from an older sender until it is upgraded. Check the saved categories before restarting transfers.

PostgreSQL records the current offer and its revision for each partner and info hash in the same transaction as the local change. The journal stores no torrent data, account or category name. A category policy change can block catalogue writes while PostgreSQL reconciles offers. Allow time for this on a large catalogue. Paused and suspended links keep tracking local changes without sending them. Removing a link clears its outgoing journal.

If a torrent is withdrawn and then offered again while the partner is offline, a new offer identifier tells the receiver that the previous authorization ended. When the receiver next checks that source, a listing with no other source loses approval. A later scan can submit it to moderation again. Editing a local title, tag or image keeps the same offer identifier and does not cause a second download.

After a successful partner check, each exporting site compares up to 64 local hashes against that link's journal. The next check continues from a stored cursor. A missing offer can be recreated with a new identifier and require moderation again. Every response also checks current local permissions. This repair pass does not reconstruct the history of a restored database.

## Resuming a large inventory

Upgrade both sites before enabling the new inventory protocol. The receiver expects a manifest on list responses. Older senders cannot provide it. Normal startup installs migration 0046.

The receiver checks the page position, number of items, order and offer identifiers before applying any withdrawals. A page contains up to 64 entries. Each batch commits the unused entries and the cursor in the same transaction as the listings. While the receiver has a saved page, it still checks withdrawals on every pass. The sender checks permissions again when serving each torrent. A changed offer cannot be accepted under an old identifier.

A page expires after an hour. On the next pass, the receiver fetches a fresh page after the last committed hash. Pausing, suspending or changing the policy clears the saved page. An absent, truncated or expired page cannot withdraw a listing by itself. Each page has a stable set of identifiers. The complete catalogue remains live, so additions behind the cursor are picked up on a subsequent scan.

## How synchronization works

- The receiver polls a bounded, ordered inventory of 64 hashes, checks up to 64 previously recorded sources and requests up to eight missing items per pass. The sender limits a batch to 5 MiB of torrent metadata before base64 encoding. Redis enforces incoming request limits and replay checks across app replicas. There is no synchronous partner request on an announce or a member download.
- Requests and responses use the pair key for authentication over HTTPS. A time window and single-use request nonce limit replay. Keep clocks synchronized. If an address changes, verify the new address before changing its pin. The application does not follow redirects.
- A receiver verifies the private info dictionary using the same preservation checks as recovery. It accepts only the stripped form, reconstructs the technical name and size and sets local statistics to zero. When the hash already exists, the receiver compares the canonical private info bytes before attaching another source. It skips mismatches. Local ownership, edits and statistics are preserved. Different hashes stay separate even if their cross-seed fingerprints match. Imports do not award an upload bonus or become new exports.
- The panel reports the last successful page and skipped items on that page. It does not certify full replication. A large catalogue can take many passes to scan. Each partner can have up to 100 proposals awaiting local review. At that threshold the receiver continues checking withdrawals and waits for moderation before requesting more objects. Check available disk space. Persistent storage has no automatic quota in this pilot.
- Removing a shared category or withdrawing a torrent becomes visible when the receiver rechecks that source. If no other source remains, an imported listing becomes inactive and loses approval. A local upload is unaffected. Reappearing imports require review again. Deleting a proposal blocks automatic reimport through any partner while its source record remains, even if a different partner was already sending it.
- Pending or withdrawn imports stay out of member searches, feeds, matching, screenshots, downloads, announces and scrapes. Staff can inspect inactive details. The Rust tracker batches concurrent requests for torrents without a local uploader and evicts those lookups immediately. This adds PostgreSQL reads so a missed Redis notification cannot leave an approved import cached for 30 seconds. Monitor database load before increasing traffic.
- The journal keeps the latest state and distinguishes a renewed offer from an uninterrupted one. It does not retain every intermediate edit. Delivery still depends on periodic scans. The pilot provides [signed custody receipts](#copy-protection) for selected cases. Account migration and automatic failover are outside its scope. [Succession](#manual-catalogue-succession) requires a separate mandate. Keep [independent backups](./backup-restore.md).

## Manual catalogue succession

A can authorize two direct custodians, B and C, to hand selected listings to two new sites, D and E. Use **Administration → Federation → Catalogue succession** on each site after applying migrations 0047 and 0048 and installing the current federation hooks. This pilot uses manual JSON transfers. Keep a confidential channel even for encrypted batches, since the accompanying mandate lists hashes and public keys. Keep clocks synchronized.

### Prepare while A is online

1. On each participating site, publish a valid local canary and choose **Show my public key and cases**. The first request creates a site identity shared by its application replicas. Back up PostgreSQL and the matching `NUXT_APP_SECRET` separately. Losing or rotating the secret can make the identity unusable. Never clone the database into a new community.
2. Confirm each operator and public key through an independent channel. Retain A's verified key outside A. A key copied from a document under review cannot establish who sent it. Two different keys alone cannot prove independent administration.
3. Pair A directly with B and C. Share the relevant categories and approve the copies at both sites. On A choose **Issue a mandate**. Match each custodian key to its link and [declare the operators and failure zones](#copy-protection). Enter 1–8 distinct private v1 info hashes and choose the validity (1–366 days, default 90) and closure delay (1–720 hours, default 24). The delay must fit inside the validity period. Each original torrent must fit in 512 KiB and have a current journal offer on both links.
4. Save the case ID and send the signed JSON to both custodians. On B and C choose **Accept custody** with the independently verified A key and the direct link to A. At least one eligible copy must exist to register a case. Use **Inspect a case** on each custodian to compare the reports. Resolve missing or pending copies before relying on them. A renewed offer can require a new mandate.

### Hand over after confirmed closure

1. An interrupted canary suspends the link. It grants no transfer rights by itself. Each custodian must try to contact A, investigate the interruption and independently choose **Confirm permanent closure after attempting contact** on the suspended link. Wait for both deadlines. A temporary outage is insufficient.
2. Install D and E independently and verify their fresh public keys. Compare the custody reports again. Agree on the same ordered list of eligible hashes, excluding every disputed, withdrawn, missing or unapproved copy.
3. On B and C choose **Lock both successors and sign** with D and E in the same order. Check before signing. Each participating database locks the ordered pair for that origin across cases and the selected hashes for this case. If B and C signed different choices, no batch can be created. The custodian whose public key sorts last chooses **Follow the other custodian's signed choice** and pastes the other approval while it is still valid. It then checks the recorded choice and signs it. The other site cannot switch, so the two never swap sides. This is refused once a batch may exist, or when the site also decided with a different custodian for the same origin. Approvals last at most one hour, bounded by the mandate and the signing site's canary. Renew only with identical choices.
4. Exchange the two approvals. Divide the work according to the operators' available bandwidth. Either custodian can **Create an encrypted batch** with both approvals for a subset of the agreed hashes. Limit each batch to 512 KiB of sanitized metadata. Create a separate batch per recipient. Only the addressed site can open it.
5. On each recipient choose **Check a batch without importing** with A's verified key and the batch JSON. Review conflicts, select a local category and choose **Submit for moderation**. New listings wait for local approval. The queue allows up to 100 pending succession proposals. Existing local edits stay intact. The recipient stores the signed mandate and both approvals. No accounts, upload credit, peers, media files or onward delegation transfer. Availability still requires seeders.

### Revoke or resume

A or either custodian can **Revoke the entire mandate**. Distribute the signed result to every other participant, including both successors. Each must **Apply a signed revocation** with the independently verified origin key. This action remains available without a valid local canary. It blocks replay and withdraws this source while preserving independent sources and local uploads.

For a monitored case, A also sends its recorded withdrawal to B and C during the next successful custody checks. The panel counts their signed acknowledgements. **Send revocations to D and E manually.** A disconnected site cannot detect a notice it never received. Previously signed approvals may still work there until expiry. Check for withdrawals before every transfer. Expiration stops new transfers and leaves accepted listings in place. Leaving ordinary federation does not distribute a revocation.

If A returns, stop outstanding deliveries and verify the operator again. Follow [manual recovery](#canary-suspension-and-manual-recovery). A successful resume clears the custodian's closure timer. It does not cancel an approval already given: the other custodian can still use it until it expires, at most one hour after signing. Revoke the mandate on every site to stop deliveries at once. A later suspension requires another confirmation and wait. Resuming the link does not overwrite D or E's decisions.

## Copy protection

Open **Administration → Federation → Catalogue succession → Copy protection** on the origin site. The administration dashboard links to **Copy monitoring** when a case needs attention or a journal offer lacks an open case. Normal publication remains available without federation. Monitoring starts when you issue a new mandate or approve strict storage. For an older mandate, coordinate its revocation and issue a new one to establish the two monitored channels. Update all participants before use.

For each custodian, enter a short **Operator** code and a **Failure zone** code. Use the same code for sites run by the same organization or sharing a common point of failure such as a hosting facility. Use Latin letters, digits, dots and hyphens. Trackarr normalizes case. These labels remain local. Verify them independently. A duplicated operator, zone or key cannot establish independent protection. No software check can establish who truly controls a machine.

### Find a listing that needs attention

1. Open **Administration → Federation → Copy monitoring**. Start with **Needs attention**. Search by local title, info hash prefix or case ID prefix. Select a diagnosis to narrow the results. Counts apply to the search across all pages. Each listing appears once per case. A listing with no open case gets its own row. Locally restricted categories and confirmed withdrawals remain searchable under **All records**.
2. With only one authorized partner, open **Partners** and review the export category on a second independent link. For a suspended link, inspect both canaries before manually restoring contact. A queued check cannot lift a suspension.
3. For an eligible listing without a mandate, **Issue a mandate** fills in the hash. Review the custodians and confirm the mandate separately. **Inspect a case** opens its detailed report. The summary uses the last recorded result and discards expired or invalidated confirmations. The detail view checks the evidence against current local metadata. Older records can require a new check after upgrade.
4. Select cases on one page and request a check. A case covering several hashes is queued once. Review any refusals, refresh and inspect the affected cases. The worker contacts partners on a later pass. This action never publishes a listing or authorizes a transfer of ownership.

On the federation page, **Reachable** indicates a recent successful canary check with no reported failure. **Last full scan** records completion of an incoming inventory pass. Pending moderation, skipped items and later changes can still cause differences between catalogues. Per-partner byte counts cover successful catalogue download responses recorded since upgrade. They exclude control traffic, manual packets and network overhead.

Members see local swarm counts. A mirrored listing can have zero local seeders even when both custodians verified their metadata. Members who already have the files can use the site's private .torrent, point their client to the existing files, and run a full recheck before seeding at 100%. Never share the personalized .torrent.

### Read the report

- Each signed response binds a fresh challenge to a custodian key, the signed document digest, scope, check time, readable hashes and revocation status. The document identifies both sites, the copy profile, the object checksum and the revision on each channel. Ordinary custodians reread approved metadata from their database. Strict custodians decrypt the saved envelope and reconstruct the sanitized torrent.
- A verifies the response against the expected key and checks the local copy, current permissions and link generation. A suspended channel, changed revision or failed check removes current protection. **Last double confirmation** stays visible for comparison. A first missing copy is marked as waiting. A missing copy after success is marked as lost. Reissuing an offer can change its revision even when the info hash stays the same.
- Allow approximately six hours between successful checks and five minutes between failed attempts. The worker takes at most one due case per active link per pass, after checking the canary. Busy links and backlogs can delay checks. Receipts expire after 24 hours. **Request a check** puts the case back in the queue. **Refresh** rereads the report without contacting partners.
- A storage receipt only establishes that the custodian attested to a read at that time. A dishonest operator can make a false statement or delete a copy later. Keep independent backups. Practise a handover on synthetic sites before relying on the procedure.
- By default, coverage applies to private v1 metadata. Strict storage can also cover local images. Neither profile covers editorial descriptions, media files or live seeders. Two verified custody copies still require both custodians to authorize an actual succession. A storage-only case grants no succession rights.

### Hold one upload until both copies are verified

1. Configure the two direct links and verify the site keys as described above. A must export the category to both sites and each must have a receiving category. Start with a new local submission awaiting moderation. Review it before granting storage rights.
2. As administrator, choose **Approve for strict storage** from the pending queue. Check the hash, both links, keys, operator codes, zones and validity. Decide whether to [include local images](#include-local-images), then confirm. The listing stays pending. Ordinary and bulk moderation cannot publish it while the hold exists. Other uploads and tracker announces do not wait for these checks.
3. Save both encrypted documents and deliver each to its named custodian over a private channel. On each custodian, select **Accept a sealed deposit**, the link to A and the independently verified A key. The deposit stays outside the catalogue. A repeated deposit can repair damaged storage. Before publication, repeating the original approval with identical sites and labels produces new envelopes for the same unexpired case.
4. On A request a check. When both current copies are confirmed, choose **Publish locally**. Trackarr checks both receipts again and commits moderation, credit and the ordinary offer journal together. Standard category sharing and receiving-site moderation now apply. Issue a separate succession mandate if needed.
5. To stop retention, choose **Revoke storage** before cutting the links. A stops counting the copies immediately. On receipt of the signed notice each custodian deletes the sealed packet and keeps a record to block replay. Wait for both acknowledgements. A cancelled or expired pending hold stays unpublished. Start a new strict case or reject the submission. Revoking storage after publication leaves the independent listing in place. Use the ordinary listing withdrawal procedure to stop sharing it.

### Include local images

Upgrade A and both custodians first. Apply the current database hooks through `npm run db:push` on each installation. On A, select **Include local images** when approving strict storage for a pending listing. The option starts off. Review the actual pixels for names, watermarks and other private information before confirming. The custodians can decrypt these images.

- Include at least one local image. Trackarr takes every attached poster, banner and native gallery screenshot (up to 12 screenshots). Each screenshot must match a local attachment in the listing's BBCode gallery. Remove remote embeds or repair missing references before retrying. The server never fetches a remote image.
- Each source must be a static WebP up to 1 MiB and 4 million pixels. All sources together must fit in 4 MiB. Trackarr strips embedded metadata and re-encodes each image to fit within 1440 × 900. The sanitized torrent and all converted images together must fit in **384 KiB**. A failed conversion or oversized package stops the operation.
- The signed manifest exposes image roles, sizes and checksums, including an aggregate checksum of the source images. Keep it private. The encrypted package contains the sanitized private v1 torrent and converted images. The technical name, size and file count come from the torrent. The package omits gallery URLs, local image filenames, editorial fields and NFO text.

Each custodian verifies and decodes every image at deposit and on each subsequent check. If a copy is damaged, resend the original packet to that custodian and request a fresh check. A local image edit invalidates cached coverage. Repeating approval requires identical sources and identical encoded output. If the profile or bytes must change, revoke the existing case and create a fresh one while the submission is still pending. Losing protection after publication leaves the listing published.

**Recovery limit.** The pilot verifies sealed storage. It has no image export or restore workflow. Catalogue sharing and succession to D and E still transfer only eligible torrent metadata. Keep separate backups of original artwork and editorial content.

## Transfer limits

Upgrade both partners before sending batches. Migration 0049 and the post-push hooks install a single PostgreSQL ledger for the entire site. Every application replica must use the same database. In **Administration → Federation → Transfer limits**, choose the bandwidth left over after local announces, browsing, database work and operating headroom. **Save** applies the settings to new reservations. A concurrent edit requires a refresh. Previously admitted work can finish.

| Setting | Initial value | What it limits |
| --- | ---: | --- |
| Incoming | 1,024 KiB/s | All incoming metadata batches together |
| Outgoing | 1,024 KiB/s | All outgoing metadata batches together |
| Per partner and direction | 512 KiB/s | Each direct channel, independently in each direction |
| Recovery and deposits | 256 KiB/s | All manually generated or accepted encrypted packets, within each directional limit |
| Storage | 1,024 MiB | Imported torrent metadata and sealed custody packets in PostgreSQL |
| Concurrent batches | 4 | Between one and four shared reservations, including pending HTTPS downloads |

Set a rate to **zero** to stop new batches in that category without breaking the pairing. Set both directional rates to zero to pause bulk work. The separate, bounded control path still checks canaries, audits existing sources for withdrawals and checks custody. Quarantine, panic, leaving federation and an unavailable replay store can close that path. Never rely on a bandwidth limit to revoke authorization.

### How the limits work

- The receiver reserves space in its incoming byte budget before requesting a batch. It signs that byte allowance with the request. The sender applies its own remaining site and partner allowances, then returns only the initial sequence that fits. The first object that does not fit remains pending. If even the first object cannot fit, the transfer waits and the cursor stays in place. A busy peer can return HTTP 429 with a retry delay.
- Budgets cover serialized JSON bodies including base64 and framing. Allow a burst of **7 MiB per direction** across all partners. The same maximum applies to a single channel. Manual packets share a smaller **2 MiB burst** within that allowance. For example, a 64 KiB/s sender can admit at most 7 MiB plus 3.75 MiB of ordinary batch data in a minute starting with full credit. HTTP headers, TLS, control messages, member traffic and media transfers are outside this calculation.
- Active reservations reduce available credit. When a batch finishes the ledger charges the actual response size and frees the unused allowance. A failed transfer of unknown length or a worker lost for 45 seconds costs the entire reservation. An unavailable ledger prevents new object transfers. A waiting channel that has received fewer bytes gets priority. The others can borrow capacity beyond its outstanding need. Waiting entries expire after 330 seconds without renewal.
- A manual handover counts at packet generation and at acceptance on the receiving site. Operators still choose the recipient and move each document. Trackarr cannot pace an external file transfer or an administrator's clipboard. A retry or new encrypted envelope can use additional credit.
- The storage ceiling applies to logical payloads. A second source for an identical listing does not consume another copy. Withdrawing access may leave bytes on disk. Deleting the imported listing or removing a sealed packet releases its recorded space. Lowering the ceiling preserves existing data. An import that would exceed it rolls back. Keep separate free space for indexes, the database journal, backups and local uploads. Monitor actual disk space outside Trackarr.
- Refresh the page to update the counters. JSON volume includes conservative charges for interrupted transfers. Metadata reports decoded bytes before moderation and deduplication. Repeated attempts can count again. Waiting partners represent recent blocked demand. The counters do not measure unique listings or physical link utilization.

## Interrupted transfers and retries

Each site uses PostgreSQL to assign one worker per link for up to 45 seconds. If the process stops, a later check can take over after expiry. The old worker cannot advance the scan, suspend the link with a stale response or clear a newer worker's reservation. Outgoing reservations survive a Redis outage. Incoming requests still need Redis for replay protection, so an outage can interrupt transfers. The catalogue endpoint returns HTTP 503 when this protection fails. Set a finite `REDIS_COMMAND_TIMEOUT_MS` if you need to bound the wait for an unresponsive Redis server. This setting affects the whole application. With Docker Compose, add it to `.env`, then recreate the app with `docker compose -f docker-compose.prod.yml up -d app`.

The receiver checks known sources and commits confirmed withdrawals before requesting new metadata. It saves the download position with the corresponding local changes. If a download fails, the next attempt resumes at that position. A malformed local position starts a new scan without deleting any listings. A malformed item with a known position can be skipped. An inconsistent page or an out-of-order response stops that attempt.

Refresh **Administration → Federation** to see completed batches and the last successful check. These counts include repeated checks. They do not measure unique torrents or prove storage at the partner. After a failure, the panel shows how long the incident has lasted and the earliest retry time when available. Catalogue retries use a randomized delay capped at five minutes. For HTTP 429 or 503, Trackarr accepts a numeric Retry-After value in seconds within that limit. The next scheduled check after that delay can retry. Other links and canary checks continue.

Pausing or manually resuming with the same destination preserves the download position. Changing the destination restarts the scan. A prolonged outage can suspend the link and require manual recovery.

## Canary suspension and manual recovery

Every active link checks its partner, including export-only links. The scheduler aims to check every 30 seconds. Catalogue transfers wait for a fresh authenticated response. The response carries an expiry and a continuity identifier, with no statement text. The application cannot determine whether a statement is truthful or validate a PGP signature on behalf of an operator.

- Withdrawal or panic closes active local links in the same database transaction. An expired local statement blocks the next transfer. Timely renewal preserves continuity. Republication after withdrawal or expiry changes the identifier, even if a partner missed the gap between checks.
- Each partner suspends its own link when it sees the interruption. If A stops publishing, B and C can still exchange with each other. In-flight imports recheck authorization before committing. Previously approved copies stay local.
- A network failure can delay detection. A successful check is valid until the earlier of the partner's reported expiry and 90 seconds after verification. A stale check blocks transfers and requires manual recovery. A prolonged outage can therefore trigger suspension even if the statement was never withdrawn.
- Suspension stops periodic checks for that link. The narrow authenticated status request remains available to verify recovery. Inspect both sites, confirm the operator through a separate trusted channel and check both public statements. If appropriate, publish a new statement. Then each affected administrator must open **Administration → Federation → Verify and resume** and confirm the selected categories. The application checks the partner again. Restarting, restoring connectivity or republishing alone cannot reopen a suspended link.

## Pause or leave

Pause stops transfers and retains existing copies. Resume by approving the settings again. Local panic mode triggers canary suspension and invalidates running imports. Review the pairing after recovery.

For a planned exit, remove the shared categories while keeping the channel open for rechecks where possible. Coordinate with the partner to verify withdrawals on their side. **Remove partner** closes one relationship locally. **Return to independent mode** revokes all configured active and paused relationships, even when the other sites are offline. Locally imported listings without another source become unavailable. Local uploads and member accounts remain. A partner can retain copies they already received, particularly if the link closes before their next check.

Removing the last link or leaving cancels pending invitations. Panic mode also cancels pending invitations. Revocation deletes the corresponding UI credential. For manual pairings remove the corresponding environment entry and recreate the app service. Always use new codes or a new manual key to reconnect.

## Restore a backup or rotate a secret

A separate [private archive pilot](./archive-storage.md) tests encrypted deposits and recovery by the original operator. It gives catalogue successors no access to the private database.

A UI pairing uses fresh X25519 keys per invitation. Both sites derive a pair key using HKDF and the two public codes. PostgreSQL stores the pending private key or the completed pair configuration encrypted under a key derived from the site's `NUXT_APP_SECRET`. Keep that secret outside the database and identical on all replicas of the site. Rotating it makes old UI pairings unreadable. Revoke missing links, cancel old invitations and pair again. Changing an address pin for a UI link also requires a fresh pairing.

An old database can contain revoked agreements. Set `FEDERATION_DISABLED=true` on every app replica, remove old manual keys and follow the [isolated recovery procedure](./archive-storage.md#restore-one-origin). The recovery hold blocks federation transactions, including pairing and archive deposits, until an operator reviews the recovery. The restore script revokes prior agreements and clears member choices. Reconnection requires fresh pairing and fresh consent. An environment override alone leaves stored credentials and policies intact.

## Rehearse a complete handover

Use a fresh build of Trackarr, Docker with local images `postgres:17-alpine` and `redis:7-alpine`, OpenSSL, and the locked Rust dependencies in the Cargo cache. Run the following from the repository root.

```sh
npm run build
bash tests/federation/v1/run.sh
```

The exercise creates private synthetic torrents and a comparison manifest before uploading anything. It starts A, B and C in separate disposable clusters. A signs two mandates, checks both custodians and exits. Its database is destroyed before D and E are provisioned. The harness records closure separately at both custodians, checks that early approval fails, then advances the test clock by one hour and one second. Real deployments must observe the full waiting period.

Both recipients check a reduced selection before completing the handover. E finishes while D receives a truncated file. The harness retries D, compares every sanitized torrent byte and signed revision with the independent manifest, and checks that moderation, membership and statistics remain local. Two fresh members then download personalized torrents through Nuxt and announce to separate Rust trackers. Results and the comparison manifest are under `e2e-results/federation/v1/local/`. Treat the results as valid only after the command succeeds and all five clusters report release.

### Optional three-host rehearsal

Use three explicitly authorized test hosts. The following command accepts SSH aliases in the order origin, first custodian, second custodian.

```sh
bash tests/federation/v1/run.sh --vps origin-host first-host second-host
```

- The origin uses a private temporary PostgreSQL 17 cluster under `/tmp`. Its SSH user needs access to the binaries in `/usr/lib/postgresql/17/bin`, the pg_trgm extension and Python 3. Use a non-root account.
- Each custodian host needs Docker, Python 3 and capacity for two disposable PostgreSQL containers. The harness uses a pinned PostgreSQL 16 Alpine image, cached after the first pull. B and D share one host, C and E the other. The five sites each have their own database and signing identity.
- SSH must permit loopback forwarding. Nuxt, Rust, Redis and the operator commands run on the control machine. Database requests travel over SSH. Each encrypted handover document makes a separate SSH round trip to its destination. One upload ends halfway through the document. The test only submits complete envelopes for admission.
- Temporary clusters stop when their SSH sessions close or after 20 minutes. Inspect the release messages and `e2e-results/federation/v1/vps/`. Elapsed times exclude the simulated wait. Reported envelope sizes exclude SSH overhead and SQL traffic. The exercise tests private v1 metadata only. Public DNS, production routing, content transfer and sustained throughput require separate tests.

### Rehearse the peer choice policy

Run `bash tests/federation/v1/run.sh --consent` for three disposable local databases. To exercise the same policy with the three test hosts above, run `bash tests/federation/v1/run.sh --consent --vps first-host second-host third-host`. The first host uses native PostgreSQL 17 and the other two use Docker. This variant needs no Rust build or Redis.

The controller introduces the third site after the initial agreement and verifies that the existing member does not join it. It compares authenticated catalogue request and response bodies before and after the choices. It then tests withdrawal, expiry, passkey rotation and account restrictions. Finally the first canary is removed and the other link must remain active. This experiment runs the policy functions directly against the three databases. It sends no member addresses.

### Test the Rust response path

Peer discovery is disabled on every installation. The Rust unit tests use synthetic addresses in memory. It cannot turn the pilot choice into permission to share a member's address.

Run `cargo test --manifest-path tracker/Cargo.toml --locked --offline` with the Rust dependencies cached. The tests cover local priority, role changes, an occupied cache, withdrawal and a restart. Only compact responses can include synthetic endpoints. The [dictionary format](https://www.bittorrent.org/beps/bep_0023.html) needs a client identifier that the lab deliberately omits. The local tracker remains responsible for counts and ratio credit.

### Rehearse a direct peer lookup

Run `bash tests/federation/v1/run.sh --peers` on a development machine with the locked Rust dependencies, Docker images `postgres:17-alpine` and `redis:7-alpine`, OpenSSL and the project dependencies. The optional `--vps` arguments follow the same order as the three-host rehearsal. Only disposable database services run on those hosts. Three Rust trackers, the test clients and HTTPS endpoints run on loopback.

The exercise grants separate, short-lived test permissions. A compact client on B starts with an empty list. It keeps its original torrent and requests an update five seconds later. B can return one synthetic seeder from A while still reporting zero local seeders. The test checks that B cannot pass this address on to C, even if B and C have a separate agreement. It also checks a stop, consent withdrawal, a blocked revocation and canary quarantine.

The test build accepts synthetic samples only and disables snapshots for this exercise. No peer route is installed on the website. Do not forward the test listener. The normal binary and the current member choice stay independent of this lab. Two minimal clients also exchange a private 16 KiB piece over loopback and verify its hash and bytes. The harness compares the two local ledgers, attempts to submit inflated partner counters, repeats the completion and checks for duplicate records. It tests a downloader on B alone and the same transfer with another downloader present on A. The client harness uses a fixed local mapping for the synthetic address. It never opens a socket to a destination supplied over the network.

### Test two BitTorrent clients

Run `bash tests/federation/v1/run.sh --clients` with the prerequisites above, a cached `node:24-alpine` image and a free Docker subnet at `198.51.100.0/24`. Building the Debian client image requires access to the package repositories on the first run. The script prints both client versions. The three transfers use disposable profiles on internal Docker networks with no published client ports. The gateway forwards tracker requests over standard input and output and adds the test credentials on the host.

Transmission seeds a single private piece to aria2. The harness kills A's tracker and blocks A's partner endpoint. aria2 then seeds another test torrent from B to Transmission on C. A final download stays on B. The harness checks the responding endpoint, local scrape totals and every downloaded byte. It uses three-second announce intervals and disables DHT, peer exchange and local discovery. See the [aria2 options](https://aria2.github.io/manual/en/html/aria2c.html#bittorrent-metalink-options). The timings include starting the receiving container. An existing peer connection can outlive a permission window.

Use `bash tests/federation/clients/load.sh --paired` separately on an idle machine with Node, Cargo and `/usr/bin/time`. Inspect the two runs with discovery disabled before attributing a slowdown to federation. The [load methodology](./server-sizing.md#peer-discovery-lab) describes the controls and limits of the comparison. Both exercises use synthetic data. They grant no member access to partner addresses.

## Local verification

To check local HTTP announces during catalogue synchronization and simultaneous recovery of two successors, build Nuxt and cache the locked Rust dependencies first. With Docker images `postgres:17-alpine` and `redis:7-alpine` available, run `bash tests/federation/lab.sh --partition --load --quick` for a functional check. Omit `--quick` on an idle host for the [repeated latency comparison](./server-sizing.md#http-announces-during-recovery). The exercise uses synthetic accounts and loopback services.

From the repository root with dependencies installed and a local Docker image for `postgres:17-alpine`, run `bash tests/federation/lab.sh`. This checks fresh installation, repeat migrations, rollback, interrupted offers and stale copy handling. It creates three temporary catalogue databases and a fourth database for two competing Node workers. It tests replays, an expired worker, overload and interrupted batch recovery using local exchanges. It does not contact public trackers.

Run `bash tests/federation/lab.sh --capacity` to test competing Node processes against one database. The second part simulates two recipients with the origin offline and one custodian slowing down. It reports synthetic payload sizes and simulated seconds. The optional tracker run also checks local announces and scrapes with all federation slots occupied.

Run `bash tests/federation/lab.sh --succession` for the five-database recovery exercise. It checks strict storage with and without artwork, rejects a signed partial deposit, simulates a lost image, repairs the copy and tests publication and withdrawal. A separate succession exercise blocks connections to A, advances the test clock, splits metadata deliveries between B and C, checks moderation on D and E, then tests manual recovery and signed withdrawals.

For a larger test, run `bash tests/federation/lab.sh --inventory`. It creates two disposable databases, imports 10,000 synthetic listings, stops after 5,100 and resumes in a new Node process. It simulates local moderation and calls the real catalogue services directly, without Internet traffic or the production timer. It samples PostgreSQL transaction state at the exchange boundary and checks that the receiver converges after concurrent changes.

For the optional browser smoke test, build the app and provide OpenSSL with local images `postgres:17-alpine` and `redis:7-alpine`. In a clean checkout, install the browser tools separately. Skip the install commands if your existing `e2e` workspace already has Playwright with its matching Chromium.

```sh
npm install --prefix e2e --no-save --package-lock=false --no-audit @playwright/test@1.65.1
e2e/node_modules/.bin/playwright install chromium
bash tests/federation/lab.sh --browser
```

This tests the administrative session, a UI pairing against a second database without manual keys, an authenticated HTTPS transfer from a real upload, shared request limits on two Nuxt processes, a 2.5-second [Redis pause](https://redis.io/docs/latest/commands/client-pause/) on the disposable container, local preview in French and Arabic on desktop and mobile, access denial for moderators, members and revoked sessions, pause, withdrawal and a restart. The test calls the receiver directly with a loopback-only transport and exercises the server override on the second application. It shuts down the origin before approving and downloading the imported torrent on the receiving site. Container ports are bound to loopback. The lab does not certify public routing, HA failover or production load.

Run `bash tests/federation/lab.sh --tracker` to include the browser checks and two loopback-only Rust trackers. Cargo must have the locked dependencies cached for an offline build. The test checks announce and scrape permissions before approval, after approval and after withdrawal, with and without a reachable Redis server. Reported milliseconds measure the first request after local withdrawal, excluding synchronization time.
