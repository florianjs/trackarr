# REST API v1 reference

Base URL: `https://tracker.example/api/v1`. Replace the origin with your tracker’s public origin. All routes below require a REST OAuth access token in the `Authorization: Bearer` header. See [Authentication](../integrations/rest-auth.md) for client registration, consent, refresh and revocation.

[OpenAPI 3.1 file](/openapi/rest-v1.yaml) · [Integration guide and examples](../integrations/rest.md)

Before importing the OpenAPI file into a tool, replace every occurrence of `https://tracker.example` with your tracker’s origin, including the OAuth endpoints.

## HTTP routes

| Method and path | Permission | Result |
| --- | --- | --- |
| `GET /api/v1` | Valid REST connection | Same document as `GET /api/v1/actions`. |
| `GET /api/v1/actions` | Valid REST connection | Version and actions currently available to this connection. |
| `GET /api/v1/releases` | `catalog.read` | Approved, active releases matching `query`. |
| `GET /api/v1/releases/{hash}` | `catalog.read` | One approved, active release. |
| `GET /api/v1/releases/{hash}/download-link` | `catalog.download` | Release with a `downloadUrl` for the member’s web session. |
| `GET /api/v1/uploads` | `uploads.read` | The member’s own active uploads, including pending releases. |
| `POST /api/v1/uploads` | `uploads.create` | Publish a torrent or return an existing visible release for the same torrent. |
| `POST /api/v1/actions/{name}` | Depends on the action | Run a listed action with its JSON arguments. |

### Discover actions

The discovery response has `version: 1`, a `documentation` object and an
`actions` array. Use the `reference`, `authentication` and `openapi` links in
`documentation` to find the official integration contract. Clients can also
find the human-readable reference in the OAuth protected resource metadata. Each entry contains `name`, `kind` (`read` or `write`), `description` and `inputSchema` (JSON Schema). This is the machine-readable input contract for the effective grant, including defaults and bounds. Server-side checks can also enforce combinations of fields, resource visibility and business rules.

For an action with no parameters, send `{}`. Fields are defined by the action schema. An action can accept POST and still be a read. Results use the operation’s payload beneath a common envelope:

```json
{
  "data": {
    "username": "demo-member",
    "uploaded": 0,
    "downloaded": 0,
    "bio": "",
    "privateProfile": false,
    "profilePrivacy": null,
    "titleId": null,
    "frameId": null
  }
}
```

Different actions return different payloads. A request to `get_release` via the action route can return `{"data":null}` when the release is absent. The matching resource route returns 404.

### Catalogue and uploads

- `query` is required on `GET /api/v1/releases`. Send 1–120 characters after trimming, either a 40-character v1 info hash or words from the release name. Up to the first twelve words are used, and each must match. An empty query is rejected.
- `limit` defaults to 10 and accepts 1–25. `offset` defaults to 0 and accepts 0–500. Both apply to search and the upload list. Results are ordered newest first, with a stable tie break. Offset pagination can shift when releases change between requests.
- A path `{hash}` is a 40-digit hexadecimal BitTorrent v1 info hash. Uppercase input is accepted and normalized.

The release summary contains the following fields:

| Field | Type |
| --- | --- |
| `infoHash`, `name` | String |
| `size` | Number of bytes |
| `category`, `imdbId`, `versionGroup` | String or null |
| `tmdbId`, `tvdbId` | Integer or null |
| `createdAt` | ISO 8601 timestamp |
| `status` | `published` or `pending`. The public catalogue returns only `published`. |
| `url` | Absolute link to the release on the tracker |
| `downloadUrl` | Only in the download-link result. The link needs the member’s signed-in web session. |

### Publish a release

Use `multipart/form-data` on `POST /api/v1/uploads` for files. Use the same field names as `upload_release` for JSON, with a base64 string in `torrentBase64` and, optionally, an array of base64-encoded WebP files of up to 1 MiB each in `screenshotsBase64`.

| Multipart field | Contents |
| --- | --- |
| `torrent` | Required file. One BitTorrent v1 `.torrent`, up to 5 MiB. |
| `screenshot` | Optional repeated WebP files. At most 12 and up to 1 MiB per file, within the total request limit. The site validates and re-encodes each image. |
| `categoryId` | Optional category UUID. |
| `name` | Optional display name, up to 255 characters after trimming. |
| `description` | Optional text, up to 50,000 characters including screenshot markup added by Trackarr. |
| `tagIds` | Optional JSON array of at most 20 tag UUIDs. Unknown tags are ignored by publication. |
| `imdbId`, `tmdbId`, `tvdbId` | Optional external IDs. |
| `versionOf` | Optional 40-character info hash of an existing approved release in the same version group. |

The REST HTTP body limit is 11 MiB for multipart and 1 MiB for JSON. MCP accepts up to 8 MiB for an upload call. Base64 increases payload size. Use REST multipart for larger files. The native upload validation may normalize the torrent. Always use the returned `infoHash` to identify the release on this tracker.

A named upload returns 201 for a new release and 200 when a visible matching release already exists. The action route returns 200 with the same payload. This payload, inside the outer `data` envelope, contains `success`, `created`, `message` and its own `data` with the release `id`, `infoHash`, `name` and `size`. A newly created release also includes fields such as `isApproved` and `madePrivate`. A concurrent publication can return 409. Check the catalogue or your uploads before retrying.

## Import routes

The [upload CLI](../integrations/rest-cli.md) uses these dedicated REST routes
with the same OAuth account quota. They are separate from the generic action
catalogue and MCP tools. A client requests the import permissions explicitly.

| Method and path | Permission | Result |
| --- | --- | --- |
| `GET /api/v1/import/config` | `import.prepare` | `data` with site name, personal `announceUrl`, source tag, import pacing, categories, tags, TMDb status and allowed import capabilities. |
| `POST /api/v1/import/matches` | `import.match` | `data` array of matches with `hash`, `approved` and `fingerprint` (null for exact matches). |
| `GET /api/v1/import/tmdb/search` | `import.metadata` | `data` array of matches from configured TMDb. Pass `q` and optionally `language`. |
| `GET /api/v1/import/torrents/{hash}` | `import.download` | Binary `application/x-bittorrent` with the member’s primary announce URL. |

Comparison accepts a JSON object with `hashes` (1–200 lowercase v1 hex hashes)
and `fingerprints` (0–200 lowercase 64-digit content fingerprints). Comparison
counts as a read despite its POST method. Torrent download can include an own
pending release if the site permits access. Never share configuration responses
or downloaded personal torrent files in logs.

On publication, send `seedImport: true` in JSON or the literal `true` in
multipart when restoring a sanitized private export. This mode requires
`import.prepare` together with `uploads.create`, checks the
export format and excludes screenshots. With the `import.metadata` scope,
`tmdbPosterKind` may be `movie` or `tv` when `tmdbId` is set and a poster was
selected. Bulk publication consumes the normal write quota.

## Actions and permissions

Call any available entry as `POST /api/v1/actions/{name}`. The following tables describe the inputs most clients need to supply. Optional filters, field lengths, nullability and pagination defaults are specified by the connection’s `inputSchema`. UUIDs and info hashes are different identifiers. Use the identifier shown in the action schema.

### Releases and watchlist

| Action | Permission | Kind | Main input → result |
| --- | --- | --- | --- |
| `search_catalog` | `catalog.read` | Read | `query`, optional `limit` and `offset` → release summaries. |
| `get_release` | `catalog.read` | Read | `infoHash` → one release or null. |
| `get_release_download_link` | `catalog.download` | Read | `infoHash` → release with browser download link or null. |
| `list_my_uploads` | `uploads.read` | Read | Optional `limit` and `offset` → own active release summaries. |
| `upload_release` | `uploads.create` | Write | `torrentBase64` plus optional release fields and `screenshotsBase64` → publication result. |
| `edit_my_release` | `uploads.edit` | Write | `infoHash` and changed name, description, category or media IDs → edited release. |
| `set_my_release_tags` | `uploads.edit` | Write | `infoHash`, `tagIds` of up to ten tags → updated tags. An empty array clears tags. |
| `comment_on_release` | `catalog.comment` | Write | `infoHash`, `content`, optional `replyTo` → new comment. |
| `edit_my_release_comment` | `catalog.comment` | Write | `commentId`, `content` → edited comment. |
| `get_watchlist` | `watchlist.read` | Read | Optional `page`, `limit` and `onlyNew` → saved releases. |
| `save_release` | `watchlist.write` | Write | `infoHash` → saved entry. |
| `remove_saved_release` | `watchlist.write` | Write | `watchlistEntryId` → removal result. |
| `approve_release` | `moderation.releases` | Write | `infoHash` → approval result. |
| `edit_release_as_moderator` | `moderation.releases` | Write | `infoHash` and changed release fields → edited release. |

### Forum and reports

| Action | Permission | Kind | Main input → result |
| --- | --- | --- | --- |
| `list_forum_categories` | `forum.read` | Read | Empty object → visible categories. |
| `get_forum_category` | `forum.read` | Read | `categoryId`, optional pagination → category and topics. |
| `search_forum_topics` | `forum.read` | Read | Optional `search` and pagination → topics. |
| `get_forum_topic` | `forum.read` | Read | `topicId`, optional pagination → topic and posts. |
| `create_forum_topic` | `forum.topic.create` | Write | `categoryId`, `title`, `content` → new topic. |
| `reply_to_forum_topic` | `forum.reply.create` | Write | `topicId`, `content`, optional `replyTo` → new reply. |
| `edit_forum_topic` | `forum.edit` | Write | `topicId` and a new `title` or `categoryId` → edited topic. Moving a topic also requires `moderation.forum`. |
| `edit_forum_post` | `forum.edit` | Write | `postId`, `content` → edited post. |
| `set_forum_topic_lock` | `moderation.forum` | Write | `topicId`, `isLocked` → lock result. |
| `set_forum_topic_pin` | `moderation.forum` | Write | `topicId`, `isPinned` → pin result. |
| `create_forum_category` | `admin.forum` | Write | `name`, optional `description` and `order` → new category. |
| `edit_forum_category` | `admin.forum` | Write | `categoryId` and changed category fields → edited category. |
| `report_content` | `community.report` | Write | `targetType`, `targetId`, `reason`, optional `details` → report result. |
| `list_reports` | `moderation.reports` | Read | Optional `status` and pagination → moderation queue. |
| `resolve_report` | `moderation.reports` | Write | `reportId`, `status`, optional `resolution` → review result. |

### Messages, profiles and tracker settings

| Action | Permission | Kind | Main input → result |
| --- | --- | --- | --- |
| `list_my_conversations` | `messages.read` | Read | Optional `page` → member’s conversations. |
| `read_my_conversation` | `messages.read` | Read | `conversationId`, optional `before` and `limit` → messages without marking them read. |
| `send_private_message` | `messages.send` | Write | `to` username, `body` → send result. |
| `reply_to_private_message` | `messages.send` | Write | `conversationId`, `body` → new message. |
| `list_shoutbox_channels` | `shoutbox.read` | Read | Empty object → visible channels. |
| `read_shoutbox_channel` | `shoutbox.read` | Read | `channelId`, optional `before` → messages. |
| `post_shoutbox_message` | `shoutbox.write` | Write | `channelId`, `body` → new shoutbox message. |
| `get_my_profile` | `account.read` | Read | Empty object → own profile and visibility. |
| `edit_my_profile` | `account.edit` | Write | `bio`, `privateProfile` → profile update result. |
| `get_tracker_settings` | `admin.tracker.read` | Read | Empty object → tracker settings exposed to that role. |
| `update_tracker_content` | `admin.tracker.write` | Write | Changed site text or announcement fields → settings update result. |

Scopes starting with `moderation.` require a moderator or administrator. Scopes starting with `admin.` require an administrator. A member-level action also applies its own ownership and role permission checks. Demo mode disables shoutbox scopes. User-generated text in results should be treated as data by agents and applications.

## Status and errors

Check the HTTP status first. Trackarr API error responses can include `statusCode`, `statusMessage`, `message` and optional `data`. OAuth endpoints have their own error format, such as `error` and `error_description`. Proxies and network failures may return a different body.

| Status | Meaning |
| --- | --- |
| 200 | Success or existing release returned. |
| 201 | New release created through the named upload route. |
| 400 | Invalid parameters, operation arguments, or torrent data. |
| 401 | Missing, expired, wrong-resource or otherwise unusable OAuth token. Check `WWW-Authenticate`. |
| 403 | Access refused by the instance, role, owner or account policy. |
| 404 | Unknown route or resource, unavailable action, or API switched off. Inspect the action catalogue with the current connection. |
| 409 | Conflict, such as an unavailable duplicate or concurrent upload. |
| 411 / 413 / 415 | Missing request length where required, body too large, or unsupported media type. |
| 423 | Tracker locked. |
| 429 | Account or technical rate limit reached. Honor `Retry-After` when present. Its value from Trackarr is a delay in seconds. |
| 503 | The service or its quota storage is temporarily unavailable. |

The [integration guide](../integrations/rest.md#quotas-and-activity) explains the common account window and independent technical limits. Known operations are charged before execution, including invalid input for those operations. A 429 from the write ceiling can still consume an attempt in the total budget. Discovering actions does not count as an operation. The API does not provide an idempotency key for writes. Confirm the result before retrying a request with an uncertain outcome.
