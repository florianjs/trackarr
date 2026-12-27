# API Reference

Trackarr exposes several interfaces for tracker operations and integrations.

- [REST API v1](./rest-v1.md) is the versioned OAuth API for third-party tools.
- [REST API integration](../integrations/rest.md) covers setup, usage and existing upload scripts.
- [Torznab](../integrations/torznab.md) serves indexers such as Prowlarr. [MCP](../integrations/mcp.md) presents Trackarr’s authorized operations to agents.
- This page describes the BitTorrent tracker protocol and selected routes used by the web application.

## Tracker Endpoints

### Announce

The announce endpoint is used by BitTorrent clients to report their status and receive peer lists.

#### HTTP Announce

```
GET /announce?info_hash={info_hash}&peer_id={peer_id}&port={port}&uploaded={uploaded}&downloaded={downloaded}&left={left}&event={event}
```

| Parameter | Type | Description |
|-----------|------|-------------|
| `info_hash` | string | 20-byte SHA-1 hash of the torrent's info dictionary (URL-encoded) |
| `peer_id` | string | 20-byte unique identifier for the client |
| `port` | integer | Port the client is listening on |
| `uploaded` | integer | Total bytes uploaded this session |
| `downloaded` | integer | Total bytes downloaded this session |
| `left` | integer | Bytes remaining to download (0 = seeder) |
| `event` | string | Optional: `started`, `completed`, `stopped` |
| `compact` | integer | Optional: 1 for compact peer list |
| `numwant` | integer | Optional: number of peers wanted (default: 50) |

**Response** (bencoded):

```
d8:completei10e10:incompletei5e8:intervali600e5:peersXX:...e
```

### Scrape

Get statistics for one or more torrents:

```
GET /scrape?info_hash={info_hash}
```

**Response** (bencoded):

```
d5:filesd20:{info_hash}d8:completei10e10:downloadedi50e10:incompletei5eeee
```

Only HTTP is served (by the `trackarr-tracker` service): there is no UDP or WebSocket tracker.

## Web application routes

These routes use the site session. The [legacy upload CLI](../integrations/rest.md#keep-existing-import-scripts) also authenticates to selected routes with its member key.

| Request | Purpose |
| --- | --- |
| `GET /api/torrents` | Browse the catalogue as a signed-in member. Filters include `search` and `categoryId`. Use `page` (default 1), `limit` (default 20, maximum 100), `sortBy` and `order` for pagination and ordering. |
| `GET /api/torrents/{hash}` | Retrieve the detail page’s data by v1 info hash. |
| `GET /api/torrents/{hash}/download` | Retrieve the personalized torrent. It includes the member’s announce passkey. |
| `GET /api/auth/status` | Check the current web session and registration state. |
| `GET /api/users/{id}` | Read a profile subject to its visibility settings. |

Web requests have per-route and per-IP limits. For example, the standard upload
route uses a mutation preset of 10 requests per minute. Tracker announces and
scrapes use the tracker service’s limits. See [REST API quotas](../integrations/rest.md#quotas-and-activity)
for the shared account limits of REST and MCP.

## Web application error responses

Check the HTTP status first. Trackarr can return a JSON envelope with
`statusCode`, `statusMessage`, `message` and optional `data`. The shape of
`data` depends on the route. For versioned client behavior, see
[REST API v1 errors](./rest-v1.md#status-and-errors).
