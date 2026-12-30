# Cross-seed and tracker recovery

Go to **Upload → Cross-seed & recovery** (`/upload/cross-seed`). Start with BitTorrent v1 `.torrent` files from a client export or community backup. Titles, magnets and info hashes alone lack the full piece and file metadata. Members still need the actual data to seed.

| Goal | Mode | What to do in your client |
| --- | --- | --- |
| Keep seeding on two trackers | **Cross-seed** | Add the second `.torrent` paused. Select the same save location as the original and force a recheck. Resume only at 100%. |
| Replace an offline tracker | **Recover a tracker** | Once the release is approved, replace the old announce URL with your personal URL on the new tracker. Keep the existing torrent and data. |

For a folder torrent, the save location is usually the **parent** of the torrent folder. If verification fails, check the path and file names before starting any transfer. The tool never modifies your client, original torrents or data files.

## Find your personal announce URL

Open **Integrations** from the account menu or go to `/integrations` on your tracker. The **BitTorrent announce URL** card contains the personal URL used by your torrent client. It is hidden by default. Use **Copy** and keep it private: it identifies your account to the tracker.

These addresses serve different applications:

| Address | Use it with |
| --- | --- |
| **BitTorrent announce URL** | A torrent client, such as qBittorrent, to announce a torrent you are already seeding. |
| **RSS** | An RSS reader or an application's RSS automation. |
| **Torznab** | An indexer application, such as Prowlarr. |

### Add the tracker in qBittorrent

Use the announce URL only for a torrent whose info hash already exists in this Trackarr catalogue. In qBittorrent WebUI, select the existing torrent, open the **Trackers** tab, right-click the tracker list and choose **Add trackers...**. Paste the complete personal announce URL, then save it. Keep the task and its data in place. Do not add a second copy of the same hash.

For a different info hash, open **Upload → Cross-seed & recovery**, download the personalised `.torrent` proposed for the match, add it **stopped** in the original save location, and force a recheck. Start it only after qBittorrent reports 100%.

## My old tracker is gone

Sign in on **one** successor you trust. Check its address independently. You need a local account there and the files on disk. Your previous ratio and account history stay with the original community. You can use this workflow even if both sites have federation turned off.

1. Stop the old tasks. Export their private v1 `.torrent` files from the client. Keep a private backup of the client's settings and note your save locations.
2. Open **Upload → Cross-seed & recovery → My old tracker is gone**. Check the displayed destination before choosing files. Only the original info hashes and content fingerprints go to that site. The assistant never publishes missing titles. It cannot see which files are complete on disk.
3. Use **Local report** to keep a private inventory of hashes and suggested actions. This file contains no paths, personal URLs or credentials. The hashes still identify releases.
4. Follow the table below for any client. Keep everything stopped until a full recheck confirms 100%. If any file is missing, renamed or incomplete, check the original storage location first.

| Result | Manual action |
| --- | --- |
| Replace announce URL | Confirm the original hash in your client. Copy the new personal announce URL from the chosen site. Edit the old tracker entry on the existing task. Preserve the folder and other trusted trackers. Avoid adding the same hash twice. |
| Add stopped | Download the matched private torrent from the chosen site. Add it stopped in the original save folder and force a recheck. Keep the old task stopped. Avoid deleting files shared by both tasks. |
| Missing or unavailable | Check the account and catalogue later. A withdrawn or hidden release can look identical to a missing one. |
| Pending, duplicate or unsafe | Wait for approval, keep one copy, or inspect the original export. Never send your old personal file to support. |

After a passkey reset, copy the new URL again. If interrupted, inspect the client before continuing. Leave any uncertain task stopped. Remove an incorrect tracker entry manually and keep the data. Never reconnect to the former address without confirming who controls it.

### Preview and apply with qBittorrent 5

Use the [local CLI](./upload-assistant#from-a-terminal) and the [qBittorrent WebUI settings](#add-matches-to-qbittorrent-5) below. Authorize the CLI on the **new** site first. With an existing script, an explicit `TRACKARR_API_KEY` for that site selects legacy mode. Provide the origin of the old **announce service** without a path or passkey and the new website origin. If the new announce service uses a separate origin, verify it independently and set `TRACKARR_ANNOUNCE_ORIGIN` to that origin. Use HTTPS for remote destinations.

```bash
umask 077
node trackarr-upload.mjs ./exports --migrate --from https://old.example --url https://new.example > preview.jsonl
```

Inspect the JSON lines locally. The first run reads up to 1,000 exports and checks real client tasks. It prints a confirmation code on the terminal when there are eligible changes. Use a separate export folder to narrow the selection.

| Action | Meaning |
| --- | --- |
| `replace` | Change the single old tracker on the original task. |
| `rotate` | Update a personal URL on the destination's existing announce endpoint. Confirm that this task belongs to the intended account. |
| `add` | Add a different hash stopped in the existing folder. Only the verified primary announce URL is included. |
| `already-present`, `duplicate`, `duplicate-target` | No edit. Check the existing task's recheck result before resuming. |
| `stop-first`, `incomplete`, `check-files`, `no-task` | Stop and verify the source task, folder layout and individual files. |
| `manual` | Check the old tracker origin or multiple trackers by hand. |
| `missing`, `pending`, `unavailable`, `unsafe`, `invalid` | No usable authorization or metadata. No changes for this entry. |

After reviewing every change, replace `CODE` with that preview's code.

```bash
node trackarr-upload.mjs ./exports --migrate --from https://old.example --url https://new.example --confirm CODE > applied.jsonl
```

The CLI compares the plan again, checks each personal download against its fingerprint and verifies client state before editing. A stale code stops the run. Avoid concurrent client changes. A per-task `recheck-requested` entry confirms a request only. **Inspect qBittorrent and start verified tasks manually.** After a failure or interruption, let pending checks finish and run a fresh preview. Completed edits stay in place. The tool never starts transfers, deletes data, restores an old URL or sends WebUI credentials to Trackarr.

## Review and publish

1. Choose a mode and select files or a directory. Only fingerprints and target info hashes are sent for comparison. The web tool accepts up to 1,000 torrents of up to 5 MiB each, or 5,000 with [Bulk upload](#bulk-upload).
2. Review the results. Matching releases can be downloaded immediately. Check the suggested categories and descriptions for missing releases, then choose **Publish**. The selection applies across pages and filters. Normal upload permissions and moderation apply. Cancel stops the remaining queue. Completed uploads remain in the catalogue.
3. Download individual torrents or a ZIP. Large sets are split into several archives of up to 64 MiB. Each file contains your passkey. Keep the archive private. Other members should download their own copies.

The comparison uses the root name, file paths in order, sizes, file attributes, piece length and piece hashes. Different tracker tags can match. Renamed files, different piece boundaries, symlinks, v2 and hybrid torrents are outside this workflow. Your torrent client verifies the data on disk.

Cross-seeding reuses a compatible private swarm with a different info hash. If none exists, publication creates a private copy tagged with this site's hostname. If the input already has the local hash, use recovery instead. Recovery only accepts a private v1 info dictionary that can be preserved byte for byte with supported fields. Public torrents, unknown extensions and unsafe source tags are refused in this mode. Neither mode copies old announce lists, comments or web seeds into uploads.

## Bulk upload

To publish a folder of existing `.torrent` files, open **Upload → Bulk upload**. It is the same workflow without the choice of a mode, for up to 5,000 files at a time.

- Choose a folder. Subfolders are read too. Releases already in the catalogue are recognised and left alone.
- Files made for another site become private copies with a new info hash. Files already made for this site keep their info hash. If they carry extra fields that this tool does not copy, they get a new one: download the published torrent before seeding.
- Allow at least 10 minutes for 2,000 files with an administrator account (240 per minute), and about 3 hours 30 with a member account (10 per minute).
- Keep the tab open and visible. The page asks before you leave, and keeps the screen on when the browser allows it.
- After a connection or server problem, the page tries the same file again for about a minute and a half, then moves on. It stops after three files in a row.
- If it was interrupted, choose the same folder again. Published releases are skipped.

For larger sets, use the command-line tool offered on the same page, in the cross-seed mode so releases already published in bulk are recognised:

```bash
node trackarr-upload.mjs ./archive --cross-seed --dry-run
node trackarr-upload.mjs ./archive --cross-seed --yes
```

It leaves files already made for this site aside. On a site upgraded from an older version, the administrator should [index older uploads](#upgrading-an-existing-tracker) first, or the tool may offer a release that is listed under its original info hash. Do not switch to `--rescue` halfway: it keeps the old info hashes and would publish the same releases a second time.

## Review a mixed collection

The browser and CLI create drafts for missing releases from the torrent name, largest file name, size and file count. They look for season and episode numbers, release group, resolution, source, language and codec markers. These are filename clues. The tool does not read the media itself. Category suggestions use your tracker’s categories, including subcategories like TV HD and FLAC.

Use **Review** to find missing categories and unresolved title matches. Use the pencil to change the display name, category or BBCode description. The category selector at the bottom applies one category to all selected drafts. Existing releases stay unchanged.

To identify selected drafts, choose **Search TMDB**, **Search AniList** or **Search TVmaze**. Available buttons depend on the administrator’s [metadata settings](./posters.md#anime-and-cartoons). TVmaze searches animated series. AniList also covers anime films. Only the chosen service receives the selected search terms. Identical searches for episodes of the same show share a result.

Trackarr preselects a single matching title of the expected type and year, when known. AniList matches can use the English, native or romanized title. AniList lists each season separately, so for season 2 and later nothing is preselected unless the query contains the season number. Review ambiguous matches and use the pencil to change the query, try another provider or skip the poster. Generated descriptions include the title and available synopsis. Hand-edited descriptions stay intact unless you choose **Regenerate**. The server stores selected posters on publication. A missing image does not cancel the upload.

Keep the tab open during publication. Standard member accounts share a limit of 10 mutations per minute. Allow about ten minutes for 100 new releases, plus any moderation time. Existing matches do not consume the upload allowance.

## Rebuild a community catalogue

Install Trackarr and open registration or invite members as usual. An administrator with an archive can use the [upload CLI](./upload-assistant#from-a-terminal) with Node.js 20.3 or later. Set `TRACKARR_URL` and [authorize the CLI](../integrations/rest-cli.md#authorize-once) on the machine that runs it. Existing torrent imports do not need media tools.

```bash
node trackarr-upload.mjs ./archive --rescue --dry-run
node trackarr-upload.mjs ./archive --rescue --yes --catalog-only --category "Music" > report.jsonl
```

The first command only compares metadata. The second publishes missing releases without writing personal copies. Run once per category if the archive is sorted. Rerunning compares against the updated catalogue and skips matches. Output is one JSON record per input, including original and target hashes when available. Keep the report private as it includes local file names. Invalid files or failed uploads set a nonzero exit status. The importer does not migrate accounts, ratios, descriptions or peers.

Members with collections on another tracker can run the same tool against exported torrents. Choose a fresh output directory and keep it private.

```bash
node trackarr-upload.mjs ./export --cross-seed --matches-only --out ./ready
node trackarr-upload.mjs ./export --cross-seed --dry-run
node trackarr-upload.mjs ./export --cross-seed --yes --out ./ready
```

The first command only downloads matches. The last also publishes missing torrents. Files are named by target hash to avoid name collisions. Existing files are never overwritten. Choose another directory after resetting a passkey. The client waits for upload limits and processes files sequentially. A large archive may take days.

Use `--lang fr` to generate descriptions in French, `--category` to override suggested categories, and `--tmdb-search` to opt in to movie and series searches. Dry runs include the proposed description in each report record. Review ambiguous titles in the web interface.

### Resume a file export

For a scheduled export, keep one private output directory and report per tracker and account. Use a fresh report name for each run. For example, with an authorized CLI profile:

```bash
umask 077
node trackarr-upload.mjs ./batch-01 --cross-seed --matches-only --non-interactive --out ./ready > batch-01.jsonl
```

The CLI writes the report to standard output. It does not read it back. To prepare the next input directory, use complete JSON lines from an actual file export:

1. Skip a source only if its current info hash matches `original`, the status was `matched` or `published`, and `ready/<target>.torrent` is still an intact regular file. A file name alone is not enough. Keep the original exports.
2. Retry missing outputs, failed or interrupted entries, and any source without a confirmed result. Revisit `pending` after moderation and `missing` after the release becomes available. A preview or a `--catalog-only` report cannot confirm an export.
3. If unsure, rerun the batch. The CLI downloads the personal torrent again to compare bytes and refuses to overwrite a different file. After a passkey reset, ignore earlier reports and export everything again to a fresh `--out` directory. The info hash can stay the same while the announce URL changes.

## Add matches to qBittorrent 5

Use the CLI on a machine that can reach your [qBittorrent WebUI](https://github.com/qbittorrent/qBittorrent/wiki/WebUI-API-%28qBittorrent-5.0%29). Set `QBITTORRENT_URL` (defaults to `http://127.0.0.1:8080`), `QBITTORRENT_USERNAME` and `QBITTORRENT_PASSWORD` in your local environment. Use HTTPS for a remote WebUI. These settings are separate from Trackarr credentials.

After publishing in the browser, point this command at the original exported torrents, including the ones that matched immediately.

```bash
node trackarr-upload.mjs ./export --cross-seed --matches-only --qbittorrent
```

The CLI contacts qBittorrent directly. It skips pending uploads and existing targets. The original torrent must be present in qBittorrent with complete files and unchanged paths. The CLI adds each new match stopped in the original save folder and requests a recheck. It never starts transfers. Check for 100% in qBittorrent before starting the new torrents. Rerun after moderation to pick up newly approved releases. Use `--dry-run` for catalogue comparison without contacting qBittorrent.

### Keep rechecks manageable

Start with a directory of two or three exports, or one large release. Run one job at a time against the same client. For a scheduled job, prevent overlapping runs and wait for the previous batch's checks to finish before submitting the next directory.

```bash
node trackarr-upload.mjs ./batch-01 --cross-seed --matches-only --qbittorrent --non-interactive > checks-01.jsonl
```

The CLI submits requests in order. qBittorrent can still be checking files after the CLI exits. Read the report's `injection` field:

- `recheck-requested` means qBittorrent received the request. Confirm that the check finished at 100% before starting the task. An earlier 100% reading can be stale.
- `already-present` means the target hash exists in qBittorrent. The CLI checks before downloading the personal torrent and checks again during handoff. It leaves the existing task alone, even if a previous run stopped before requesting its check.
- `pending-approval` means the CLI skipped the handoff. Rerun after approval.

If you cannot confirm a check, keep the task stopped and inspect it in qBittorrent before requesting another one.

## Upgrading an existing tracker

Migration `0040_seed_fingerprints.sql` creates an index table. New uploads populate it automatically. Exact info-hash lookups work immediately. To also match older uploads with different source tags, run the following once after the upgrade.

```bash
docker compose -f docker-compose.prod.yml exec app ./node_modules/.bin/tsx scripts/index-seeds.ts
```

The indexer processes small batches, skips unsupported metadata and can be restarted. It does not change torrent files or info hashes.
