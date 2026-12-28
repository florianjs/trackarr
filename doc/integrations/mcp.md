# MCP integration

::: warning Caution: MCP can send tracker data outside this site
Anything a connected agent reads may be sent to a third-party AI provider and retained under its terms. A covered provider can be subject to laws such as the US CLOUD Act even when the data is stored abroad. [18 U.S.C. § 2713](https://uscode.house.gov/us/usc/t18/s2713/)

- Access to private messages or staff tools can disclose other members’ data without their consent.
- An agent can make mistakes or follow misleading instructions embedded in forum posts, comments or descriptions. It can act with every permission you grant.
- Grant only the permissions you need and revoke connections you no longer use. Revocation does not erase data already sent.
- A locally run model avoids sharing data with an AI provider if the client keeps that data on your device.
:::

MCP is an optional interface for agents. The tracker administrator enables it under **Administration → Integrations → MCP**. Enable the [REST API](./rest.md) first to configure access and quotas. Members can copy the endpoint and manage their app connections under **Integrations**.

## Configure the server

Pass the following variables to the Trackarr app process. The supplied production Docker Compose file forwards these variables from the Compose environment.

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

See [API authentication](./rest-auth.md) for the shared issuer, token lifecycle and client registration. For a tracker at `https://tracker.example`, use the complete MCP resource URL `https://tracker.example/mcp`.

Add the Trackarr address ending in `/mcp` to the agent and use its pre-registered OAuth client option. The redirect URI must match the one displayed by the client. The browser asks the member to sign in, choose the requested permissions, and return to the agent. Client-managed registration and API keys are outside the current integration.

### High-availability deployment

`docker/ha/compose.yml` deliberately lists the application environment instead of forwarding every optional variable from a site’s `.env`. Add the MCP variables through a small, private override on **each** app site. Keep the same origin, cookie key and client registrations on every replica. Do not edit the shared HA composition.

```yaml
# site-mcp.override.yml
services:
  app:
    environment:
      MCP_ORIGIN: ${MCP_ORIGIN}
      MCP_OAUTH_COOKIE_KEY: ${MCP_OAUTH_COOKIE_KEY}
      MCP_OAUTH_CLIENTS: ${MCP_OAUTH_CLIENTS}
```

Start the site with the standard HA file and this override. Store the values in that site’s private environment file, outside version control.

Keep the override selected for every later Compose command on that site. Add the following to the site's private `.env`, next to its existing HA configuration:

```dotenv
COMPOSE_FILE=compose.yml:site-mcp.override.yml
```

Then `docker compose up -d`, upgrades and recreations continue to load both files. Run those commands from that site's `docker/ha/` directory. Do not remove `COMPOSE_FILE` while MCP is enabled, or a later `docker compose up -d` can recreate `app` without the REST and MCP configuration.

## Documentation for agents

The MCP server identifies the official Trackarr documentation when a client
connects. It also exposes a **Trackarr documentation** resource that clients
can read at `trackarr://documentation`. The resource links to the official
guides for helping members, setting up MCP and building third-party clients.

If you are building an HTTP client, start with the [REST API reference](../reference/rest-v1.md),
its OpenAPI description and the [OAuth setup guide](./rest-auth.md). Register a
REST OAuth connection for your application and use `GET /api/v1/actions` to
discover the operations granted on that instance.

## Permissions and limits

- **Browse the catalogue** lets an agent search and open approved, active releases. **View my uploads** also includes the member's own active releases awaiting approval.
- Separate permissions cover release uploads, edits, comments and watchlists, the forum, private messages, shoutbox, profile, moderation and selected tracker settings. The tracker administrator enables the available permissions and the member chooses which ones to grant to each client. Publishing, sending and editing capabilities are optional.
- Each action calls the relevant Trackarr handler, including its normal account, role, content and ownership checks. Tools which act as a member retain that level of access even for a staff account. Moderation and administration each require an eligible role and the relevant grant on the connection.
- The administrator can restrict access to staff or allow members and staff. Staff restrictions, account status and the current API policy are evaluated on every request.
- Each account shares its API quota across REST applications, MCP agents and enabled legacy imports. The default is 60 total requests and up to 20 write operations in a 60-second window. A write consumes both budgets. The window, total limit and write limit are configurable separately from Torznab. The shared quota returns HTTP 429 with `Retry-After`. Also handle tool errors returned inside a successful HTTP response, including validation and native route failures. The account limit requires Redis. OAuth endpoints also use separate per-IP counters.
- The REST API administration page includes activity statistics, account usage and account blocking. A blocked account cannot use existing REST or MCP OAuth connections or create new ones. The optional journal records authenticated request types and outcomes for up to seven days, capped at 1,000 entries. Request bodies, responses, tokens and IP addresses are excluded from the journal.
- Connections are valid for up to 30 days and can be revoked individually. Signing out everywhere invalidates the account's existing grants. The emergency lock clears MCP grants and authorizations.
- Search results contain member-supplied names and catalogue metadata. The separate download-link permission opens the normal authenticated browser download. Uploads accept a private BitTorrent v1 `.torrent` supplied as base64.
