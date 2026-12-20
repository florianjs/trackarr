# Tor Onion Service & Minimizing Outbound Calls

Trackarr is built for a clearnet HTTPS deployment managed by `scripts/install.sh` and Let's Encrypt. It does **not** ship native Tor, I2P, or Yggdrasil support, and BitTorrent peer connections themselves still happen directly between peers over the network they use.

This page documents how to run Trackarr **behind a Tor v3 onion service** without ACME / Certificate Transparency logs, without exposing a public monitoring domain, and how to turn off every outbound call Trackarr can make.

::: warning What this does and does not hide
Putting the web app and tracker HTTP endpoint behind an onion service avoids public DNS records and Certificate Transparency entries for your domains. It does **not** make BitTorrent swarms anonymous: standard BitTorrent clients exchange direct IP addresses inside the swarm unless every member routes peer traffic over a VPN or overlay network.
:::

## 1. Disable ACME & Public Monitoring in Caddy

The default `docker/caddy/Caddyfile` requests Let's Encrypt certificates for three hostnames:

- `{$DOMAIN}` (main web app → `trackarr-app:3000`)
- `{$TRACKER_DOMAIN}` (announce/scrape → `trackarr-tracker:8080`)
- `{$MONITORING_DOMAIN}` (Beszel → `trackarr-beszel:8090`)

Every certificate issued by Let's Encrypt is permanently recorded in public Certificate Transparency (CT) logs.

For an onion-only setup, replace Caddy's TLS blocks with local HTTP listeners bound only to loopback (so Tor forwards into them without touching public DNS or ACME):

```caddyfile
{
	auto_https off
}

# Main web app (reachable via Tor onion service only)
http://127.0.0.1:8081 {
	header {
		X-Frame-Options "SAMEORIGIN"
		X-Content-Type-Options "nosniff"
		X-XSS-Protection "1; mode=block"
		Referrer-Policy "strict-origin-when-cross-origin"
		-Server
	}
	encode gzip zstd
	request_body {
		max_size 16MB
	}
	reverse_proxy trackarr-app:3000 {
		header_up X-Real-IP {remote_host}
		header_up X-Forwarded-For {remote_host}
		header_up X-Forwarded-Proto http
	}
}

# Tracker announce/scrape endpoint (reachable via Tor onion service only)
http://127.0.0.1:8082 {
	header {
		-Server
		X-Content-Type-Options "nosniff"
	}
	request_body {
		max_size 64KB
	}
	reverse_proxy trackarr-tracker:8080 {
		header_up X-Real-IP {remote_host}
		header_up X-Forwarded-For {remote_host}
	}
}
```

### Keeping Beszel off public DNS

Remove the `{$MONITORING_DOMAIN}` site block from your Caddyfile so Beszel has no public hostname and no CT entry. Access Beszel over an SSH tunnel or a private VPN (such as WireGuard) instead:

```bash
ssh -L 8090:127.0.0.1:8090 user@your-server
```

## 2. Expose with a Tor v3 Onion Service

On the host, configure `torrc` with two separate onion services (or one service routing paths):

```text
HiddenServiceDir /var/lib/tor/trackarr-web/
HiddenServiceVersion 3
HiddenServicePort 80 127.0.0.1:8081

HiddenServiceDir /var/lib/tor/trackarr-announce/
HiddenServiceVersion 3
HiddenServicePort 80 127.0.0.1:8082
```

Restart Tor and read the generated `.onion` hostnames from:

```bash
sudo cat /var/lib/tor/trackarr-web/hostname
sudo cat /var/lib/tor/trackarr-announce/hostname
```

Point Trackarr's public URLs at those onion addresses in `.env`:

```bash
NUXT_PUBLIC_SITE_URL="http://<web-onion>.onion"
NUXT_PUBLIC_ANNOUNCE_URL="http://<announce-onion>.onion/announce"
TRACKER_HTTP_URL="http://<announce-onion>.onion/announce"
```

Do not set `Strict-Transport-Security` on plain-HTTP `.onion` responses, and note that `.onion` addresses already provide end-to-end encryption and server authentication through Tor.

::: tip Cookies over HTTP `.onion`
Browser security rules treat `.onion` differently across clients. Verify login cookies and Web Crypto (PBKDF2) behavior in Tor Browser after deploying.
:::

## 3. Outbound Calls & How to Disable Each One

Every outbound network call Trackarr can make from the app container, and how to turn it off:

| Outbound destination | Default | Purpose | How to disable |
|---|---|---|---|
| `https://api.github.com/repos/florianjs/trackarr/releases?per_page=30` | **Enabled** | Checks for newer releases and security update notices (`server/utils/releaseStatus.ts`). | Set `UPDATE_CHECK=false`. |
| `https://api.themoviedb.org/3` | Disabled (opt-in) | Downloads torrent posters when fetching from TMDB (`server/utils/tmdb.ts`). | Leave `TMDB_API_KEY` unset. |
| Discord / Slack / custom webhook URLs | Disabled (opt-in) | Sends security alerts outside the admin panel (`server/utils/alerts.ts`). | Leave `DISCORD_WEBHOOK_URL`, `SLACK_WEBHOOK_URL`, and `SECURITY_WEBHOOK_URL` unset. |
| Panic watchdog probes (`1.1.1.1:443`, `9.9.9.9:443`, `8.8.8.8:443`) and IP URLs (`1.1.1.1/cdn-cgi/trace`, `1.0.0.1/cdn-cgi/trace`) | Disabled (opt-in) | Checks uplink connectivity and public IP for automatic panic mode (`server/plugins/panic-watchdog.ts`). | Leave the automatic trigger disabled in **Admin → Security → Remote panic trigger**. |
| `https://api.pixhost.to/images` | Opt-in action | Uploads screenshots from the Upload Assistant (`server/utils/pixhost.ts`). | Do not use Pixhost upload, or point `PIXHOST_API_URL` to a local stand-in. |
| `mempool.space` / Solana RPC | Disabled (opt-in) | Verifies open Bitcoin / Solana invoices for paid registration (`server/plugins/payment-watcher.ts`). | Do not configure Bitcoin or Solana receiving addresses in paid registration settings. |
| Monero daemon (`MONERO_DAEMON_ADDRESS`) | Disabled (opt-in) | Lets `monero-wallet-rpc` sync blocks for paid registration. | Leave `MONERO_ENABLED` / `MONERO_WALLET_RPC_URL` unset, or point at your own `monerod`. |

### Minimal "no third-party egress" checklist

In `.env`:

```bash
UPDATE_CHECK=false
# Keep TMDB_API_KEY, DISCORD_WEBHOOK_URL, SLACK_WEBHOOK_URL, SECURITY_WEBHOOK_URL unset
# Keep MONERO_ENABLED / MONERO_WALLET_RPC_URL unset
```

In the admin panel:

- Leave **Remote panic trigger → Automatic trigger** disabled.
- Leave Bitcoin and Solana receiving addresses unconfigured in **Paid registration**.
- Keep external links/images blocked in **Admin → Security → Torrent descriptions** (the default), and remove `pixhost` from trusted hosts if you do not want members' browsers fetching screenshots from Pixhost.

## Related

- [Security Overview](/guide/security)
- [Environment Variables](/reference/env)
- [Remote Panic Trigger](/guide/remote-panic)
- [Paid Registration](/guide/paid-registration)
- [Upload Assistant](/guide/upload-assistant)
