# REST API v1 reference

Base URL: `https://tracker.example/api/v1`. Replace the origin with the
tracker’s public origin. Every route below requires a REST OAuth access token
in the `Authorization: Bearer` header. See
[Authentication](../integrations/rest-auth.md) for registration, consent,
refresh and revocation.

[OpenAPI 3.1 file](/openapi/rest-v1.yaml) ·
[Integration guide](../integrations/rest.md)

## HTTP routes

| Method and path | Permission | Result |
| --- | --- | --- |
| `GET /api/v1` | Valid REST connection | Same document as `GET /api/v1/actions`. |
| `GET /api/v1/actions` | Valid REST connection | Version and actions available to this connection. |
| `GET /api/v1/releases` | `catalog.read` | Approved, active releases matching `query`. |
| `GET /api/v1/releases/{hash}` | `catalog.read` | One approved, active release. |
| `GET /api/v1/releases/{hash}/download-link` | `catalog.download` | Release with a member browser download link. |
| `GET /api/v1/uploads` | `uploads.read` | The member’s active uploads, including pending releases. |
| `POST /api/v1/actions/{name}` | Depends on the action | Run a listed read action with JSON arguments. |

## Discover actions

The discovery response has `version: 1`, a `documentation` object and an
`actions` array. The documentation object links to the official reference,
authentication guide and OpenAPI file. Each action contains its `name`,
`kind`, description and JSON Schema input contract.

For an action with no parameters, send `{}`. Results use an operation payload
beneath a common envelope:

```json
{
  "data": []
}
```

A request to `get_release` through the action route can return
`{"data":null}` when absent. The matching resource route returns 404.

## Catalogue and uploads

- `query` is required on `GET /api/v1/releases`. Send 1–120 characters after trimming, either a 40-character v1 info hash or terms from the release name. An empty query is rejected.
- `limit` defaults to 10 and accepts 1–25. `offset` defaults to 0 and accepts 0–500. Both apply to search and the upload list. Results are ordered newest first with a stable tie break.
- A path `{hash}` is a 40-digit hexadecimal BitTorrent v1 info hash. Uppercase input is accepted and normalized.

The release summary contains:

| Field | Type |
| --- | --- |
| `infoHash`, `name` | String |
| `size` | Number of bytes |
| `category`, `imdbId`, `versionGroup` | String or null |
| `tmdbId`, `tvdbId` | Integer or null |
| `createdAt` | ISO 8601 timestamp |
| `status` | `published` or `pending`. The public catalogue returns only `published`. |
| `url` | Absolute link to the release on the tracker |
| `downloadUrl` | Only in the download-link result. The member’s browser session is required. |

## Actions and permissions

Call an available entry as `POST /api/v1/actions/{name}`. Optional filters,
field lengths, nullability and pagination defaults are in the connection’s
`inputSchema`.

| Action | Permission | Kind | Main input → result |
| --- | --- | --- |
| `search_catalog` | `catalog.read` | Read | `query`, optional `limit` and `offset` → release summaries. |
| `get_release` | `catalog.read` | Read | `infoHash` → one release or null. |
| `get_release_download_link` | `catalog.download` | Read | `infoHash` → release with browser download link or null. |
| `list_my_uploads` | `uploads.read` | Read | Optional `limit` and `offset` → own active release summaries. |

## Status and errors

Check the HTTP status first. Trackarr API errors can include `statusCode`,
`statusMessage`, `message` and optional `data`. OAuth endpoints use their
own error format.

| Status | Meaning |
| --- | --- |
| 200 | Success. |
| 400 | Invalid parameters or action arguments. |
| 401 | Missing, expired, wrong-resource or unusable OAuth token. Check `WWW-Authenticate`. |
| 403 | Access refused by the instance, role, owner or account policy. |
| 404 | Unknown route or resource, unavailable action, or API switched off. |
| 423 | Tracker locked. |
| 429 | Account or technical rate limit reached. Honor `Retry-After` when present. |
| 503 | Service or quota storage temporarily unavailable. |

Known operations are charged before execution, including invalid input for
recognized operations. Discovering actions does not count as an operation.
