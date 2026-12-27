# REST API

The REST API lets approved applications act on a member’s behalf. Enable it under **Administration → Integrations → REST API** and choose the audience and available permissions. The same settings apply to MCP when the MCP adapter is enabled. Both use the same Trackarr operations, account checks and quota.

## Authorize a client

Register the application and its exact redirect URI on the server. REST and MCP use the [same OAuth server configuration](./mcp.md#configure-the-server). The REST resource is the tracker origin followed by `/api/v1`.

1. Discover the issuer at `/.well-known/oauth-protected-resource/api/v1` on the tracker origin.
2. Use the issuer’s authorization and token endpoints. Send the REST resource as the `resource` parameter and use Authorization Code with PKCE S256.
3. The member signs in on the tracker and chooses which requested permissions to grant.
4. Send the access token as `Authorization: Bearer <access-token>`. Use a separate authorization for the MCP resource. Members can revoke either connection in **Integrations**.

The REST API is intended for native tools and server-side integrations. Use the browser for consent. Runtime client registration is disabled.

## Call an operation

| Request | Purpose |
| --- | --- |
| `GET /api/v1/actions` | Discover the actions available to this grant, with descriptions, read/write indicators and input schemas. |
| `GET /api/v1/releases?query=…&limit=10&offset=0` | Search approved active releases. |
| `GET /api/v1/releases/:hash` | Retrieve an approved active release. |
| `GET /api/v1/releases/:hash/download-link` | Retrieve the URL for the member’s web session to download a personalized torrent. |
| `GET /api/v1/uploads?limit=10&offset=0` | List the member’s releases, including their pending submissions. |
| `POST /api/v1/uploads` | Submit one private v1 `.torrent` as the multipart field `torrent`. Optional fields include `categoryId`, `name`, `description`, `imdbId`, `tmdbId`, `tvdbId`, `versionOf` and `tagIds` as a JSON array. |
| `POST /api/v1/actions/:name` | Call a listed action using its JSON input. This also covers operations for the forum, messages, profiles and staff. |

Operations return JSON under the `data` key. The server applies the account’s current permissions, ownership rules and the accepted grant to each operation. The body of a generic action uses the site’s JSON size limit. Use multipart for larger torrent files. Uploaded torrents go through the site’s existing validation and moderation workflow.

## Quotas and legacy imports

REST and MCP share a total request budget per account and an additional ceiling for writes. The defaults are 60 requests, including up to 20 writes, per 60 seconds. Protocol discovery and OAuth have their own technical protection. On HTTP 429, use `Retry-After` and avoid repeating a write after an ambiguous connection failure. Torznab has independent counters.

**Legacy import API** preserves the installed upload CLI and other existing scripts. Enabled by default, it accepts the member’s existing `tk_` Bearer key for upload configuration, cross-seed comparison, torrent publication, personalized torrent download and optional TMDb search on the historical routes. These calls use the shared account quota while the REST API is enabled. Only publication counts as a write. Native route limits still apply. The CLI keeps those native limits when REST is disabled. Turning off legacy import refuses `tk_` on the five import routes. The key remains usable by Torznab according to its own settings.

The activity panel tracks OAuth operations from REST and MCP. Legacy requests participate in quota enforcement when applicable and retain their existing route-level controls.
