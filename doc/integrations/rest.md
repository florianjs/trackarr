# REST API integration

Trackarr’s versioned REST API lets an application read the catalogue on behalf
of a member. The first release covers catalogue search, release details, the
member’s own uploads and a browser download link. It does not replace Torznab
for Prowlarr or the *arr applications.

| If you are building… | Use |
| --- | --- |
| An application that reads the Trackarr catalogue | [REST API v1](../reference/rest-v1.md) with an OAuth connection |
| An indexer connection for Prowlarr or the *arr apps | [Torznab](./torznab.md) |
| A release upload, import or cross-seed workflow | Trackarr’s existing web and CLI tools |

## Set up the instance

1. Set the public tracker origin and register the OAuth clients you accept. The [authentication guide](./rest-auth.md#register-a-client) gives the environment variables and a registration example.
2. Open **Administration → Integrations → REST API**. Turn it on and choose **Staff only** or **Members and staff**.
3. Enable the catalogue, download and own-upload permissions that client applications may request. A member chooses a subset at consent. The member’s current role and the site’s policies still apply.
4. Save the settings. Adjust the account request window and limit in the REST API settings if needed.

The REST API is off by default.

### Quotas and activity

The default window is 60 seconds with up to 60 calls per member. Every recognized
operation counts, including a search with no result. OAuth negotiation and the
action catalogue do not consume this budget. Torznab keeps its own limits.

Separate per-IP and native route protections still apply. Honor
`Retry-After` when Trackarr returns 429.

Use the statistics, accounts and optional journal tabs in **REST API** to inspect
activity and block an account. The journal caps entries at 1,000 across seven
days. It records the client, operation class and outcome. It excludes request
and response bodies, IP addresses and tokens.

Panic mode revokes REST OAuth connections and deletes the REST activity
counters and journal in the same PostgreSQL transaction. The database enforces
this cleanup when a rollback keeps the migrated database. Members authorize
their applications again after unlocking the tracker. If Panic Mode starts
while a read is in progress, the service checks the lock and authorization
generation again before returning the result.

[Restoring a database backup](../guide/backup-restore.md#restoring) also requires
clients to reconnect. The supported restore process clears REST connections
and activity before restarting the app.

## Make your first requests

Use the [OAuth walkthrough](./rest-auth.md) to obtain an access token for the
resource `https://tracker.example/api/v1`. The examples assume
`TRACKARR_ORIGIN` contains your tracker origin and
`TRACKARR_ACCESS_TOKEN` comes from a credential store.

Read the authorization header from standard input so the token stays out of
command arguments:

```sh
trackarr_curl() {
  curl --fail-with-body --silent --show-error --header @- "$@" <<EOF
Authorization: Bearer ${TRACKARR_ACCESS_TOKEN}
EOF
}
```

List the operations available to this connection:

```sh
trackarr_curl "${TRACKARR_ORIGIN}/api/v1/actions"
```

Search approved releases by title, with up to ten results:

```sh
trackarr_curl --get \
  --data-urlencode 'query=Example release' \
  --data-urlencode 'limit=10' \
  "${TRACKARR_ORIGIN}/api/v1/releases"
```

With `uploads.read`, call `GET /api/v1/uploads` to list the member’s active
uploads, including releases awaiting approval. With `catalog.download`,
`GET /api/v1/releases/{hash}/download-link` returns a release page download
link. It requires the member’s active browser session and does not expose a
personal torrent file to the API client.

## Handle an error

- **401** — confirm the token has the REST audience, then refresh or reconnect.
- **403 or 404** — check the instance settings and grant. The action catalogue shows operations currently available to the connection.
- **429** — wait for `Retry-After` when present and reduce parallelism.
- **423 or 503** — consult the [status reference](../reference/rest-v1.md#status-and-errors).

The [complete v1 reference](../reference/rest-v1.md) describes the routes,
response envelopes and permissions.
