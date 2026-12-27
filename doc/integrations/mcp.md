# MCP integration

MCP is an optional, read-only interface for agents. The tracker administrator enables it under **Administration → Integrations → MCP access**. Members can use **Integrations → AI agents** to copy the endpoint and manage their connections.

## Configure the server

Pass the following variables to the Trackarr app process. For Docker Compose, pass them to the app service using a local override or its environment configuration.

| Variable | Value |
| --- | --- |
| `MCP_ORIGIN` | Origin of the tracker, for example `https://tracker.example`, with no path or trailing slash. The proxy must preserve the public Host header. Plain HTTP is accepted for loopback development. |
| `MCP_OAUTH_COOKIE_KEY` | A separate random secret of at least 32 characters. Keep the same key on every app replica. |
| `MCP_OAUTH_CLIENTS` | JSON array of OAuth clients approved by the operator. Each entry has an `id`, a display `name`, and exact `redirectUris`. For a confidential client add a `secret` and, if required, `tokenAuthMethod` set to `client_secret_post`. The default for confidential clients is `client_secret_basic`. |

This example registers a local public client.

```json
[
  {
    "id": "local-agent",
    "name": "Local agent",
    "redirectUris": ["http://127.0.0.1:44997/callback"]
  }
]
```

Add the Trackarr address ending in `/mcp` to the agent and use its pre-registered OAuth client option. The redirect URI must match the one displayed by the client. The browser asks the member to sign in, choose the requested permissions, and return to the agent. Client-managed registration and API keys are outside the current integration.

## Permissions and limits

- **Browse the catalogue** lets an agent search and open approved, active releases. **View my uploads** also includes the member's own active releases awaiting approval.
- The administrator can restrict access to staff or allow members and staff. Staff restrictions, account status and the current MCP policy are evaluated on every request.
- Each account shares its quota across all of its agents. The default is 60 requests per 60 seconds. The configured window and request limit are independent of Torznab. A limit response uses HTTP 429 with `Retry-After`. The account limit requires Redis. OAuth endpoints also use the tracker’s per-IP request protection with separate counters.
- Connections are valid for up to 30 days and can be revoked individually. Signing out everywhere invalidates the account's existing grants. The emergency lock clears MCP grants and authorizations.
- Search results contain member-supplied names and catalogue metadata. They do not contain personal tracker credentials or downloadable torrent files.
