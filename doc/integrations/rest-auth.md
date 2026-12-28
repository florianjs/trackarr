# Authenticate an API client

REST API v1 uses OAuth 2.0 Authorization Code with PKCE S256 for registered applications. The built-in upload CLI uses OAuth device authorization. In both cases each member authorizes the application in their browser, and the client calls the API with an opaque Bearer token.

## Use the built-in CLI

The official upload CLI uses [OAuth device authorization](./rest-cli.md#authorize-once).
Its public client ID is `trackarr:upload-cli`. Configure the origin and cookie key
below, enable REST API and select the import scopes. There is no separate client
entry or redirect URI to set up for this tool.

## Register a client

These settings are shared by REST and [MCP](./mcp.md). Pass them to the Trackarr app process. The Compose files forward these environment variables. On a single server, recreate the app container after editing `.env`: `docker compose -f docker-compose.prod.yml up -d app`. A restart is not enough. For several servers, follow the [high-availability steps](./mcp.md#high-availability-deployment).

| Variable | Value |
| --- | --- |
| `MCP_ORIGIN` | Exact public origin, for example `https://tracker.example`. Include the port if it is nonstandard. Omit a path and trailing slash. The proxy must preserve the public Host header. Plain HTTP is accepted for loopback development only. |
| `MCP_OAUTH_COOKIE_KEY` | Dedicated random secret of at least 32 characters. Keep it identical across app replicas. |
| `MCP_OAUTH_CLIENTS` | Register at least one client here to connect third-party applications. Set this variable to a JSON array of 1–16 clients with distinct `id` values. The bundled upload CLI has its own registration. Each client has a display `name` and 1–4 exact `redirectUris`. Use HTTPS for deployed callbacks. HTTP loopback callbacks are supported for local clients. |

Example value of `MCP_OAUTH_CLIENTS` for a native public client:

```json
[
  {
    "id": "local-tool",
    "name": "Local tool",
    "redirectUris": ["http://127.0.0.1:44997/callback"]
  }
]
```

A confidential client can set a `secret` of at least 24 characters. It authenticates to the token and revocation endpoints using `client_secret_basic` by default, or `client_secret_post` if registered with that `tokenAuthMethod`. A public client uses `client_id` and PKCE without a client secret. Keep confidential credentials in backend storage. A client secret identifies the application and does not replace the member’s authorization.

Register clients on the tracker you are connecting to. There is no dynamic registration, client-credentials grant or password grant. Enable the [REST API and its permissions](./rest.md#set-up-the-instance) before starting authorization. Use a server-side or native HTTP client for the protected requests. The browser handles the member’s session and consent.

## Discover the endpoints

For a tracker at `https://tracker.example`:

| Item | Value |
| --- | --- |
| REST resource | `https://tracker.example/api/v1` |
| REST resource metadata | `GET /.well-known/oauth-protected-resource/api/v1` |
| OAuth authorization server metadata | `GET /.well-known/oauth-authorization-server/mcp/oauth` |
| OAuth issuer | `https://tracker.example/mcp/oauth` |
| Authorization endpoint | `GET /mcp/oauth/auth` |
| Device authorization endpoint | `POST /mcp/oauth/device/auth` for the built-in upload CLI. |
| Token endpoint | `POST /mcp/oauth/token` |
| Token revocation endpoint | `POST /mcp/oauth/token/revocation` |
| MCP resource | `https://tracker.example/mcp` |

Read the protected-resource metadata and follow its `authorization_servers` entry. The issuer metadata declares the authorization, token and revocation endpoints. A 401 from the REST resource also advertises its metadata URL in the `WWW-Authenticate` Bearer challenge. Validate the resource and issuer against the configured tracker origin. Pin the exact origin in your client.

Use the tracker’s published issuer. REST and MCP use separate resource audiences. For `https://tracker.example`, request `https://tracker.example/api/v1` for REST and `https://tracker.example/mcp` for MCP. [OAuth protected-resource metadata (RFC 9728)](https://www.rfc-editor.org/rfc/rfc9728.html) · [Resource indicators (RFC 8707)](https://www.rfc-editor.org/rfc/rfc8707.html)

## Walk through authorization

Use your OAuth library to implement these steps. The request examples use the public client registered above.

### 1. Send the member to the authorization endpoint

Generate a fresh random `state` and a fresh PKCE `code_verifier`. Keep both in the client until the callback. Derive `code_challenge` as the unpadded base64url encoding of the SHA-256 digest of the verifier. Send these parameters as a URL-encoded query:

| Parameter | Example or rule |
| --- | --- |
| `response_type` | `code` |
| `client_id` | `local-tool` |
| `redirect_uri` | `http://127.0.0.1:44997/callback` exactly as registered |
| `resource` | `https://tracker.example/api/v1` |
| `scope` | `catalog.read uploads.read offline_access` as one space-separated value. Request `offline_access` for background refresh. |
| `state` | Fresh random value tied to this authorization |
| `code_challenge` | The computed S256 challenge |
| `code_challenge_method` | `S256` |

The member signs in on Trackarr and selects which requested permissions to grant. If the browser session changes before approval, Trackarr asks the member to review the request again. The API can expose fewer permissions than the application requested. The tracker intersects the grant with administrator settings, role and instance restrictions. A refused request can return `error=access_denied`. [Proof Key for Code Exchange (RFC 7636)](https://www.rfc-editor.org/rfc/rfc7636.html)

### 2. Exchange the code

Validate `state` and the response issuer (`iss`) against the authorization you started. Exchange the single-use code promptly. It expires after 90 seconds.

```sh
curl --config - "${TRACKARR_ORIGIN}/mcp/oauth/token" <<EOF
fail-with-body
silent
show-error
data-urlencode = "grant_type=authorization_code"
data-urlencode = "client_id=local-tool"
data-urlencode = "redirect_uri=http://127.0.0.1:44997/callback"
data-urlencode = "resource=${TRACKARR_ORIGIN}/api/v1"
data-urlencode = "code=${TRACKARR_AUTHORIZATION_CODE}"
data-urlencode = "code_verifier=${TRACKARR_PKCE_VERIFIER}"
EOF
```

The token endpoint returns OAuth JSON with `access_token`, `token_type`, and `expires_in`, plus `refresh_token` when issued. Store tokens in the client’s secure credential store. Avoid printing the token response in automated jobs. Do not send tokens in query strings or as command arguments. The access token lasts up to ten minutes.

### 3. Use the connection

Send `Authorization: Bearer <access-token>` to the exact resource origin. Start with `GET /api/v1/actions` to see the actions the member can currently perform through this connection. Permissions can change after consent.

The application calls only its resource endpoints with the token. The member signs in and approves on the tracker origin. Keep the member’s password, browser cookie and `tk_` key out of the application.

Approve `import.download` only for a trusted application that handles seeding. The personalized files and announce URL contain the member’s BitTorrent passkey, which torrent clients use independently of OAuth. Disconnecting an app revokes its API connection. To invalidate a passkey it already received, reset the passkey from **Integrations** and replace the affected torrents in your client.

## Refresh, revoke and reconnect

When a refresh token is available, post `grant_type=refresh_token`, `client_id`, `refresh_token` and the original `resource` to the same token endpoint as form fields:

```sh
curl --config - "${TRACKARR_ORIGIN}/mcp/oauth/token" <<EOF
fail-with-body
silent
show-error
data-urlencode = "grant_type=refresh_token"
data-urlencode = "client_id=local-tool"
data-urlencode = "refresh_token=${TRACKARR_REFRESH_TOKEN}"
data-urlencode = "resource=${TRACKARR_ORIGIN}/api/v1"
EOF
```

Persist the replacement refresh token when returned. Serialize refreshes for a connection. Reuse of a rotated token revokes the connection, and the member must authorize the application again. A connection has a 30-day maximum lifetime and there are up to ten active application connections per member.

A member can disconnect the application in **Integrations → Connected applications**. An OAuth client can request token revocation at `/mcp/oauth/token/revocation` using a form with `token`, its client authentication, and optionally `token_type_hint`. Delete local tokens when disconnecting. Signing out everywhere, an account restriction or emergency locking can invalidate access. Administrators can block an account’s REST access from the REST API accounts tab.
