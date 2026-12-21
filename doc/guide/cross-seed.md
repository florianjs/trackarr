# Cross-seed and tracker recovery

Go to **Upload → Cross-seed & recovery** (`/upload/cross-seed`). Start with BitTorrent v1 `.torrent` files from a client export or community backup. Titles, magnets and info hashes alone lack the full piece and file metadata. Members still need the actual data to seed.

| Goal | Mode | What to do in your client |
| --- | --- | --- |
| Keep seeding on two trackers | **Cross-seed** | Add the second `.torrent` paused. Select the same save location as the original and force a recheck. Resume only at 100%. |
| Replace an offline tracker | **Recover a tracker** | Once the release is approved, replace the old announce URL with your personal URL on the new tracker. Keep the existing torrent and data. |

For a folder torrent, the save location is usually the **parent** of the torrent folder. If verification fails, check the path and file names before starting any transfer. The tool never modifies your client, original torrents or data files.

## Review and publish

1. Choose a mode and select files or a directory. Only fingerprints and target info hashes are sent for comparison. The web tool accepts up to 200 torrents of up to 5 MiB each.
2. Review the results. Matching releases can be downloaded immediately. Review the selected missing releases, pick an optional category and choose **Publish**. Normal upload permissions and moderation apply. Cancel stops the remaining queue. Completed uploads remain in the catalogue.
3. Download individual torrents or a ZIP (up to 64 MiB of torrent metadata). Each file contains your passkey. Keep the archive private. Other members should download their own copies.

The comparison uses the root name, file paths in order, sizes, file attributes, piece length and piece hashes. Different tracker tags can match. Renamed files, different piece boundaries, symlinks, v2 and hybrid torrents are outside this workflow. Your torrent client verifies the data on disk.

Cross-seeding reuses a compatible private swarm with a different info hash. If none exists, publication creates a private copy tagged with this site's hostname. If the input already has the local hash, use recovery instead. Recovery only accepts a private v1 info dictionary that can be preserved byte for byte with supported fields. Public torrents, unknown extensions and unsafe source tags are refused in this mode. Neither mode copies old announce lists, comments or web seeds into uploads.

## Rebuild a community catalogue

Install Trackarr and open registration or invite members as usual. An administrator with an archive can use the [upload CLI](./upload-assistant#from-a-terminal) with Node.js 20.3 or later. Set `TRACKARR_URL` and `TRACKARR_API_KEY` using the API key from **Integrations**. Existing torrent imports do not need media tools.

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

## Upgrading an existing tracker

Migration `0040_seed_fingerprints.sql` creates an index table. New uploads populate it automatically. Exact info-hash lookups work immediately. To also match older uploads with different source tags, run the following once after the upgrade.

```bash
docker compose -f docker-compose.prod.yml exec app ./node_modules/.bin/tsx scripts/index-seeds.ts
```

The indexer processes small batches, skips unsupported metadata and can be restarted. It does not change torrent files or info hashes.
