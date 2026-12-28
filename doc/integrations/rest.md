# REST API integration

Trackarr’s versioned REST API lets an application perform selected actions on behalf of a member. Typical uses include searching the catalogue, publishing a release, listing your uploads and matching torrent exports.

| If you are building… | Use |
| --- | --- |
| An application or script that acts for a member | [REST API v1](../reference/rest-v1.md) with an OAuth connection |
| An indexer connection for Prowlarr or the *arr apps | [Torznab](./torznab.md) |
| An agent connected to Trackarr | [MCP](./mcp.md) using the same account quotas |
| Uploads, cross-seed or import automation from a terminal | [Upload CLI with OAuth](./rest-cli.md) |
| An existing importer using a member key | [Legacy import API](#keep-existing-import-scripts) |

## Set up the instance

1. Set the public tracker origin and OAuth cookie key. Register any third-party clients you accept. The [authentication guide](./rest-auth.md#register-a-client) gives the environment variables and a registration example. The upload CLI already has a client registration.
2. Open **Administration → Integrations → REST API**. Turn it on and select **Staff only** or **Members and staff**.
3. Enable the permissions your clients need. A member chooses a subset at consent. The member’s current role, ownership and the site’s permission rules still apply. Start with `catalog.read` for catalogue search.
4. Save the settings. Adjust the request window and limits in the REST API limits tab if needed.

The REST API is off by default.

### Quotas and activity

The default window is 60 seconds with up to 60 calls in total and up to 20 writes per member. Each recognized operation uses the total budget. A write also uses the write budget. For example, 20 writes leave up to 40 calls available for reads in that account’s current window. All OAuth applications for that account share the same counters. Legacy import requests also count when REST API is enabled. Torznab has independent counters.

Separate per-IP and native route limits still apply. A search can return zero results and still count as an operation. Checking the action catalogue and opening an OAuth interaction are subject to technical protections. They do not consume the operation budget.

Use the statistics, accounts and journal tabs in **REST API** to inspect OAuth activity and block accounts. The optional journal caps entries at 1,000 across seven days and identifies the client, the surface, and the outcome. It excludes request bodies, response bodies, IP addresses and tokens. Legacy import calls contribute to the quota when applicable. The activity views cover OAuth calls.

Panic mode revokes REST OAuth connections and deletes the REST activity
counters and journal in the same PostgreSQL transaction. The database enforces
this cleanup when a rollback keeps the migrated database. Members authorize
their applications again after unlocking the tracker. If Panic Mode starts
while an operation is in progress, the service checks the lock and authorization
generation again before returning the result.

[Restoring a database backup](../guide/backup-restore.md#restoring) also requires
clients to reconnect. The supported restore process clears REST connections
and activity before restarting the app.

## Make your first requests

Use the [OAuth walkthrough](./rest-auth.md) to obtain an access token for the resource `https://tracker.example/api/v1`. The examples assume `TRACKARR_ORIGIN` contains your tracker’s origin and `TRACKARR_ACCESS_TOKEN` comes from your client’s credential store.

Read the authorization header from standard input so the token stays out of the command arguments:

```sh
trackarr_curl() {
  curl --fail-with-body --silent --show-error --header @- "$@" <<EOF
Authorization: Bearer ${TRACKARR_ACCESS_TOKEN}
EOF
}
```

List the actions your current connection may call:

```sh
trackarr_curl "${TRACKARR_ORIGIN}/api/v1/actions"
```

Search for approved releases by title, with up to ten results:

```sh
trackarr_curl --get \
  --data-urlencode 'query=Example release' \
  --data-urlencode 'limit=10' \
  "${TRACKARR_ORIGIN}/api/v1/releases"
```

To list your own active submissions, including releases awaiting approval, grant `uploads.read` and call `GET /api/v1/uploads`. To call an action without a dedicated route, post its JSON arguments to `/api/v1/actions/{name}`. For example, `list_my_uploads` takes an empty object by default and requires `uploads.read`:

```sh
trackarr_curl \
  --json '{}' \
  "${TRACKARR_ORIGIN}/api/v1/actions/list_my_uploads"
```

With `uploads.create`, send a private BitTorrent v1 `.torrent` file of content you can share:

```sh
trackarr_curl \
  --form 'torrent=@./example.torrent;type=application/x-bittorrent' \
  --form-string 'name=Example release' \
  "${TRACKARR_ORIGIN}/api/v1/uploads"
```

Read `data.data.infoHash` in the upload reply. Trackarr can return an existing visible release for the same torrent, and a new release can require moderation. For a swarm client, use the personalized file obtained from the tracker. The REST download-link action returns a link for a signed-in browser. The dedicated import routes and the legacy import API support binary download for an unattended importer.

## Keep existing import scripts

**Allow legacy import tools** is on by default. This switch accepts a member’s existing `tk_` Bearer key on five upload CLI routes. Its effect is independent of whether the versioned REST API is on. The key is available in the member’s **Integrations** page. Treat it and personalized torrent files as credentials.

| Request | Purpose |
| --- | --- |
| `GET /api/upload-assistant/config` | Read import settings, categories, tags and the personal announce URL. |
| `POST /api/torrents/matches` | Compare up to 200 v1 hashes and optional content fingerprints with the catalogue. Send JSON with `hashes` and `fingerprints` arrays. |
| `POST /api/torrents` | Upload one `.torrent` using the existing multipart contract. |
| `GET /api/torrents/{hash}/download` | Download the personal `.torrent` of an authorized release. |
| `GET /api/tmdb/search` | Look up metadata when the instance has configured TMDb. |

The supported workflow is in [Upload assistant](../guide/upload-assistant.md) and [Cross-seed & recovery](../guide/cross-seed.md). Follow the import tool’s comparison and recheck steps before seeding. Use only a release you have finished and can share.

If REST API is on, these calls use the shared account quota. Comparison is a read, even though its request uses POST. Publication uses both limits, and native route limits still apply. If REST API is off, the enabled legacy importer uses its native limits. You can turn off legacy key access without changing web session access or your Torznab settings.

The read-only REST policy remains available during rollback. Import permissions, the write limit and the legacy import setting are kept for the next upgrade. The [rollback script](../guide/rollback.md#when-the-database-changed) requires a release that enforces the legacy import setting when those imports are disabled.

## Handle an error

- **401** — confirm the token has the REST audience and refresh or reconnect as appropriate. Use resource metadata from the challenge to find the issuer.
- **403 or 404** — check the instance switches and the grant. Use the action catalogue to confirm the action is available to this connection. The tracker’s normal permissions and resource visibility also apply.
- **429** — wait for `Retry-After` if present and reduce parallelism. Retry reads after the wait. For a write with an uncertain result, check the current state before repeating it.
- **423 or 503** — follow the [status reference](../reference/rest-v1.md#status-and-errors) for a locked tracker or unavailable service.

See the [complete v1 reference](../reference/rest-v1.md) for routes, fields, response envelopes and the list of permissions.
