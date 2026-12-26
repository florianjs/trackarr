# Staff access over a VPN

The first line of protection belongs on the staff device. A server already receives a source address before it can read a session or learn someone's role. Even a rejected request can reach a reverse proxy, a CDN and rate limits. A login warning cannot undo that. The VPN endpoint itself still knows the address from which you connect.

## Dedicated browser (experimental, Linux)

Use a dedicated, unprivileged Linux desktop session or guest VM. Have the operator prepare a [WireGuard-only network namespace](https://www.wireguard.com/netns/) for the browser. The WireGuard UDP socket belongs in the outer namespace. Inside, keep only loopback and the WireGuard interface, an IPv4 default route over the tunnel, and DNS servers reachable through the tunnel. Keep IPv6 inside the tunnel or disabled. Never attach a fallback interface. Use a dedicated resolver configuration with IPv4 nameserver addresses and `hosts: files dns`. Isolate host resolver sockets, browser processes and desktop portals from this session.

Copy the launcher to the device before visiting the site. Inside that environment, run the following with Node 26, iproute2 and desktop Firefox installed.

```sh
node tools/staff-browser.mjs https://tracker.example
```

The launcher inspects local network configuration before opening a fresh temporary profile. It makes no external address checks. A failed check displays a warning in the terminal. The temporary profile is deleted when Firefox closes or the launcher is interrupted. The namespace provides ongoing isolation when WireGuard stops responding. The launcher cannot verify the VPN provider, the remote exit or desktop isolation. Do not use a normal browser as a fallback. On macOS and Windows this launcher refuses to start. Use a dedicated isolated Linux guest if available.

Before relying on this setup, use a test destination you control. Check packet captures on the physical uplink during startup, tunnel failure, reconnect, DNS queries and IPv6 attempts. Only encrypted VPN transport should leave that environment. Test with the tunnel removed as well as a failed peer. Do not open the production site to test for leaks.

## Optional server check

Set `STAFF_VPN_EXITS` on every web replica to a comma-separated list of exact exit IPs, for example `192.0.2.50,2001:db8::50`. Leave it empty to opt out. Use dedicated, stable exits. This checks addresses, so anyone sharing the exit still needs normal authentication and staff 2FA. No external VPN lookup runs.

Configure trusted proxies explicitly, strip client-supplied forwarding headers at the edge and prevent direct access to the origin. If there is no proxy set `TRUSTED_PROXIES=none`. Never allowlist a reverse proxy. See [forwarded address trust](https://developer.mozilla.org/en-US/docs/Web/HTTP/Reference/Headers/X-Forwarded-For).

Test in staging first. The policy covers initial admin creation, admin and moderator sign-in, subsequent web sessions, RSS, upload and Torznab credentials. It does not cover BitTorrent clients, peers, previously opened streams or arbitrary visits from an unprotected browser. When configured, successful staff logins clear the stored last login address. The multi-account guard therefore no longer compares new members with staff addresses. A refused address is not written to the database, but the login and flood limits keep it in Redis until their short window ends. Existing logs and historical records are unaffected. A malformed list blocks staff. To recover, correct the exits from the server console and restart all web replicas. There is no browser override.
