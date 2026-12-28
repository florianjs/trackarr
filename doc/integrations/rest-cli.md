# Upload CLI with OAuth

Use `trackarr-upload.mjs` to publish local media or work with existing `.torrent` exports. Download the script from **Upload → Upload assistant** or **Cross-seed** on your tracker. Existing torrent imports need Node.js 20.3 or later. MediaInfo and ffmpeg are optional for inspecting video and creating screenshots when publishing from media files.

## Enable the CLI on the tracker

The bundled `trackarr:upload-cli` application is registered automatically. Set `MCP_ORIGIN` to the tracker’s public origin and configure `MCP_OAUTH_COOKIE_KEY` as described in [API authentication](./rest-auth.md#register-a-client). An additional OAuth client registration is only needed for a separate application.

In **Administration → Integrations → REST API**, activate the API and choose who can connect. Enable the import permissions you need:

| Permission | What it allows |
| --- | --- |
| `import.prepare` | Read import settings, categories, tags and the tracker announce URL. The URL is personalized when `import.download` is also approved. |
| `import.match` | Compare torrents by exact info hash or compatible content fingerprint. |
| `import.download` | Obtain the member’s announce passkey and personalized `.torrent` files for their torrent client. |
| `import.metadata` | Use configured TMDb search and add a selected poster when importing. |
| `uploads.create` | Publish torrents subject to the member’s upload permissions and moderation. |

The CLI uses REST API quotas. [REST API reference](../reference/rest-v1.md#import-routes)

## Authorize once

Run this on the machine and under the account that will perform imports:

```sh
node trackarr-upload.mjs auth login --url https://tracker.example --profile seedbox
```

Open the URL printed by the CLI in a browser and confirm the code shown in the terminal. Sign in to your tracker and review the permissions. The CLI waits for approval and exits after saving the connection. For a profile that only compares, previews or downloads, add `--read-only` to leave out publication.

You can open the URL on your phone or another computer. It only needs access to the tracker website. The CLI machine also needs outbound access to the tracker. It does not need a browser, a public address, an SSH port forward or a temporary callback server. A code is short-lived. If it expires or you deny the request, start a new login. [OAuth Device Authorization Grant, RFC 8628](https://www.rfc-editor.org/rfc/rfc8628.html)

Subsequent runs use the same origin and profile. Supply them as flags or in `TRACKARR_URL` and `TRACKARR_PROFILE`. The default profile is `default`.

## Choose a workflow

Examples use the same origin and profile as the login above:

```sh
export TRACKARR_URL=https://tracker.example
export TRACKARR_PROFILE=seedbox

# Prepare a release locally.
node trackarr-upload.mjs "/data/Example release" --dry-run --screens 0

# Preview an archive without publishing or downloading anything.
node trackarr-upload.mjs ./exports --cross-seed --dry-run

# Download only the matches that already exist.
node trackarr-upload.mjs ./exports --cross-seed --matches-only --out ./ready

# Publish missing torrents. Keep the existing hash when rescuing an archive.
node trackarr-upload.mjs ./exports --rescue --yes --catalog-only
```

- **Publish from files** uses preparation and publication permissions. A dry run prepares local files and does not publish. If the returned torrent hash differs from the one built locally, download the personalized file from Trackarr and use that file for seeding.
- **Cross-seed and rescue** use preparation and comparison. Enable publication for missing releases, binary download for `--matches-only` or to collect personal torrents after publication, and metadata if you use `--tmdb-search`. The CLI preflights these permissions before the batch.
- **qBittorrent** uses the local qBittorrent WebUI settings. Tracker OAuth is a separate connection. The CLI retains the [stopped-add and recheck workflow](../guide/cross-seed.md#add-matches-to-qbittorrent-5).
- **Migration** uses preparation, comparison and download on the **destination** tracker. Keep the existing `--confirm` preview flow. You do not need an OAuth connection to the old tracker to compare exports already on disk. Follow [the migration guide](../guide/cross-seed.md#preview-and-apply-with-qbittorrent-5) for the announce origins and qBittorrent settings.

## Run on a seedbox, in Docker or from a scheduler

Authorize first as the job’s user. In a container, mount a private writable directory and point `TRACKARR_CONFIG_DIR` at that directory. Use the same UID and mount for the initial login and all later jobs. A restart can then reuse the rotated credential. Without an explicit directory, the CLI stores connections under `${XDG_CONFIG_HOME:-$HOME/.config}/trackarr-upload`.

Use `--non-interactive` for scheduled jobs. Supply `--yes` for a publication run, or choose `--dry-run` or `--matches-only`. The import command does not start a sign-in or ask for approval in a non-interactive run. The separate `auth login` command works over SSH even without a browser on the server.

The CLI refreshes access during long jobs and saves the rotated token in a private file for that tracker and profile. Keep the credentials directory private and outside Git, logs and shared volumes. Use distinct named profiles for distinct accounts on one tracker. A running job keeps the login it started with. If another login replaces that profile, the job stops before its next tracker request and must be restarted. The grant can last up to 30 days on Trackarr. If it expires, is revoked or the last refresh outcome could not be confirmed, the job reports that the profile needs authorization again. A new approval must come from the member. Reconnecting on a workstation alone does not write credentials to a job running on a separate server.

If a stopped CLI process leaves a lock file, confirm that no job is using the profile before removing the lock file named by the CLI. Run `auth login` again from the machine that runs the job.

## Disconnect or keep an existing legacy script

Run `node trackarr-upload.mjs auth logout --url https://tracker.example --profile seedbox` to disable the local connection and revoke it on the tracker. If server revocation is unconfirmed, the CLI retains the inactive credentials in its private directory for a retry. Run the same logout command again on the same machine and profile once the tracker is reachable.

A replacement login makes the new connection available while retiring the old one. If the CLI reports an unconfirmed revocation, run `auth login` again on the same machine with the same tracker, profile and permissions when the tracker is reachable. The CLI retries the pending revocations and leaves a fresh connection active for that profile. Restart any job that was already using the profile. If the tracker’s connection limit blocks a new login, run `auth logout` for the same profile first. This disables its current connection while retrying the pending revocations. Authorize the profile again, then restart its jobs.

If a device login stops midway, run `auth login` or `auth logout` for the same profile to retire any grant the CLI saved before stopping. If the machine stopped before the CLI saved the credentials and the entries are indistinguishable, plan a restart of your CLI jobs. Disconnect the Upload CLI connections in **Integrations → Connected applications**, then authorize the profiles you still use.

Existing scripts can keep using `--key`, `TRACKARR_API_KEY` or a previously saved legacy connection while **Allow legacy import tools** is enabled. An explicit key selects the legacy importer. An OAuth authorization failure does not retry the operation with a key. The legacy key and every personalized `.torrent` are sensitive. [Legacy import API](./rest.md#keep-existing-import-scripts)

Implicit legacy selection applies when both `--profile` and `TRACKARR_PROFILE` are unset. HTTPS and loopback HTTP origins use the default OAuth profile once it exists. After logout or an incomplete profile on those origins, run `auth login` to reconnect or select the legacy importer explicitly. Remote plain-HTTP origins use their saved legacy connection when both profile settings are unset.
