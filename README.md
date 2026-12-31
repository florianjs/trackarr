<div align="center">

<a href="https://florianjs.github.io/trackarr/">
  <picture>
    <source media="(prefers-reduced-motion: reduce)" srcset="doc/public/trackarr.webp">
    <img src="doc/public/trackarr.gif" width="100%" alt="Trackarr: run a private BitTorrent tracker on your server and invite your community to share. The Kraken rises under a full moon.">
  </picture>
</a>

<br>

[![Live demo](https://img.shields.io/badge/Live_demo-93e8d1?style=for-the-badge)](https://trackarr.florianargaud.com/) [![Documentation](https://img.shields.io/badge/Documentation-0b1a33?style=for-the-badge)](https://florianjs.github.io/trackarr/) [![Discord](https://img.shields.io/badge/Discord-5865F2?style=for-the-badge&logo=discord&logoColor=white)](https://discord.gg/pC5J6aPmsU) [![Latest release](https://img.shields.io/github/v/release/florianjs/trackarr?style=for-the-badge&label=Release&labelColor=0b1a33&color=5b3f8c)](https://github.com/florianjs/trackarr/releases/latest)

</div>

> [!IMPORTANT]
> **Trackarr is independent.** We are not, and never will be, affiliated with any tracker running in production.
>
> This project is for educational purposes, and we support projects that stay within the law. You are responsible for your own tracker and for what is shared on it.
>
> Before you start one, take the time to choose your hosting provider and domain registrar carefully: read their terms of use, and check the laws that apply to you and to them.

### More from the creator of Trackarr

<p align="center">
  <a href="https://github.com/florianjs/ownroot"><img src="doc/public/readme/ownroot.webp" width="410" alt="ownroot: Run your own private DNS server."></a>
  <a href="https://seedboxos.com/"><img src="doc/public/readme/seedboxos.webp" width="410" alt="Seedbox OS: Sell seedboxes under your own brand."></a>
</p>

## Install

On a Linux server, with `example.com`, `announce.example.com` and `monitoring.example.com` already pointing to it:

```bash
curl -fsSL https://raw.githubusercontent.com/florianjs/trackarr/main/scripts/install.sh -o install.sh
chmod +x install.sh
sudo ./install.sh
```

The script asks for your domains, then sets up Docker, HTTPS, the firewall, the database, the tracker and monitoring. **Register the first account right away**: it becomes the administrator.

[Installation guide](https://florianjs.github.io/trackarr/guide/getting-started) • [Choose a server](https://florianjs.github.io/trackarr/guide/server-costs) • [Try it on your computer](https://florianjs.github.io/trackarr/guide/local-production) • [Something went wrong?](https://florianjs.github.io/trackarr/guide/troubleshooting#installation-issues)

<br>

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="doc/public/screens/dashboard.webp">
  <img alt="Member home page with a featured release, ratio, seeding stats and new arrivals" src="doc/public/screens/dashboard-light.webp">
</picture>

## Features

<img src="doc/public/readme/features.webp" width="100%" alt="For members: a harbor worth coming back to">

<table>
<tr>
<td width="50%" valign="top">
<a href="doc/public/screens/torrents.webp"><img src="doc/public/screens/torrents.webp" alt="Torrent list with categories and filters"></a>
<h3>🔎 Find it fast</h3>
Full-text search, filters, and IMDb, TMDb or TheTVDB IDs.
</td>
<td width="50%" valign="top">
<a href="doc/public/screens/torrent.webp"><img src="doc/public/screens/torrent.webp" alt="Release details and available editions"></a>
<h3>🎞️ Compare editions</h3>
Every version of a title on one page.
</td>
</tr>
<tr>
<td width="50%" valign="top">
<a href="doc/public/screens/profile.webp"><img src="doc/public/screens/profile.webp" alt="Profile with a custom banner, avatar frame and trophies"></a>
<h3>🏆 Seed, earn, show off</h3>
Points buy upload credit, invitations, frames and banners.
</td>
<td width="50%" valign="top">
<a href="doc/public/screens/messages.webp"><img src="doc/public/screens/messages.webp" alt="Private conversation between two members"></a>
<h3>💬 Talk to each other</h3>
Private messages, forum, shoutbox, comments and bounties.
</td>
</tr>
</table>

| Also for members | |
| --- | --- |
| 📡 **[Automate](https://florianjs.github.io/trackarr/integrations/torznab)** | Torznab for Prowlarr, Sonarr and Radarr, plus personal RSS feeds |
| 📤 **[Upload assistant](https://florianjs.github.io/trackarr/guide/upload-assistant)** | Files in, published torrent out: MediaInfo, screenshots and description, on the web or from the command line |
| 🌱 **[Cross-seed](https://florianjs.github.io/trackarr/guide/cross-seed)** | Match files you already have and send them to qBittorrent |

<br>

<a href="https://florianjs.github.io/trackarr/guide/media-player">
  <picture>
    <source media="(prefers-reduced-motion: reduce)" srcset="doc/public/player-intro.webp">
    <img src="doc/public/player-intro.gif" width="100%" alt="Trackarr intro: a lighthouse under a full moon, with the arms of the Kraken rising from the sea.">
  </picture>
</a>

<h3>🍿 Press play</h3>

Watch or listen on the torrent page, streamed from the seeders without downloading first. Choose audio tracks and subtitles, jump anywhere, or cast to another screen. Staff decide what playback costs in ratio, from nothing to the full amount. [How it works](https://florianjs.github.io/trackarr/guide/media-player)

**[▶ Try it on the live demo](https://trackarr.florianargaud.com/torrents/c013a5877cf7908aca5c9a6ed2489744b1e930a9)**: create an account, then play the film at the top of the home page.

<img src="doc/public/screens/player.webp" width="100%" alt="Media player on a torrent page, with its controls over the picture and subtitles on">

<br>

<img src="doc/public/readme/staff.webp" width="100%" alt="For staff: your rules, your lighthouse">

<a href="doc/public/screens/admin.webp"><img src="doc/public/screens/admin.webp" width="100%" alt="Admin dashboard with tracker activity and the moderation queue"></a>

| In the admin panel | |
| --- | --- |
| ⚖️ **[Set the rules](https://florianjs.github.io/trackarr/guide/admin)** | Ratio, hit and run, freeleech, invitations and upload moderation |
| 🎨 **[Make it yours](https://florianjs.github.io/trackarr/guide/appearance)** | Custom appearance, light and dark themes, 9 interface languages |
| 🪙 **[Charge for sign-up](https://florianjs.github.io/trackarr/guide/paid-registration)** | Optional, in Bitcoin, Monero, Solana or Nano, without a payment processor |
| 📈 **[Watch the server](https://florianjs.github.io/trackarr/guide/monitoring)** | Host and container stats with alerts, through Beszel |
| 🤝 **[Federate](https://florianjs.github.io/trackarr/guide/federation)** | Share a catalogue with a partner site (admin pilot) |

## Security

<img src="doc/public/readme/security.webp" width="100%" alt="Security: steal the database, learn next to nothing">

<table>
<tr>
<td width="33%" valign="top">
<h3>🔑 Zero-knowledge login</h3>
The password never leaves the browser. The server stores only a hash of a value derived from it.
<br><br>
<a href="https://florianjs.github.io/trackarr/guide/zero-knowledge-auth">How it works</a>
</td>
<td width="33%" valign="top">
<h3>🚨 Panic mode</h3>
One action encrypts torrents, credentials and posts. A secret link can trigger it from any device.
<br><br>
<a href="https://florianjs.github.io/trackarr/guide/panic-mode">How it works</a>
</td>
<td width="33%" valign="top">
<h3>🛡️ Abuse protection</h3>
Two-factor sign-in, proof of work, rate limits, IP blocks, honeypots and a staff audit log.
<br><br>
<a href="https://florianjs.github.io/trackarr/guide/security">All protections</a>
</td>
</tr>
</table>

<img src="doc/public/readme/login-diagram.webp" width="100%" alt="The browser turns the password into a verifier with PBKDF2 and SHA-256. Only the verifier is sent, over TLS, with a single-use challenge. The server stores a scrypt hash of it, with the salt.">

<img src="doc/public/readme/attack-chart.webp" width="100%" alt="Security audit of v1.4.0. One crafted 8 KB request froze the site for 45 s, and is now refused in 3 ms. Three 250 MB requests raised memory to 1.7 GB, and it now stays at 86 MB.">

> [!WARNING]
> Without the panic password, data encrypted by panic mode is **permanently lost**. There is no recovery, by design.

Trackarr is not an anonymity system: read the [threat model](https://florianjs.github.io/trackarr/guide/threat-model) for its limits and the [security audits](https://florianjs.github.io/trackarr/guide/security-audits) for the attacks tested and what is still open. After installing, [harden the server](https://florianjs.github.io/trackarr/guide/security) and [schedule backups](https://florianjs.github.io/trackarr/guide/backup-restore). Found a vulnerability? [Report it privately](SECURITY.md).

## Performance

<img src="doc/public/readme/performance.webp" width="100%" alt="Rust tracker: 8,000 members on a 6 GB VPS">

The 8,000 members are simulated, on a shared VPS (5 vCPUs, 6 GB of RAM) that was also generating the load.

<img src="doc/public/readme/speed-chart.webp" width="100%" alt="Before and after optimization. Tracker statistics with 12 million peers: 2.24 s to 1.07 s. Longest tracker delay during maintenance with 1 million peers: 980 ms to 23 ms. Sorting 347,871 torrents: 2.39 s to 1.77 s.">

How many members can your server hold? Find out with a throwaway installation, on a server without users:

```bash
curl -fsSL https://raw.githubusercontent.com/florianjs/trackarr/main/scripts/capacity-test.sh -o capacity-test.sh
sudo bash capacity-test.sh
```

[How the test works](https://florianjs.github.io/trackarr/guide/test-your-server) • [Benchmarks](https://florianjs.github.io/trackarr/guide/server-sizing) • [Server sizes and budgets](https://florianjs.github.io/trackarr/guide/server-costs)

## Update

```bash
cd /opt/trackarr &&
git checkout main &&
git fetch --tags origin &&
git merge --ff-only "$(git describe --tags --abbrev=0 --match 'v[0-9]*' --exclude '*-*' origin/main 2> /dev/null || echo origin/main)" &&
sudo ./scripts/install.sh
```

Your settings, secrets and data are kept, and the database is dumped first. Coming from an old version? Read the [upgrade notes](https://florianjs.github.io/trackarr/guide/getting-started#updating) first.

[Update from the admin panel](https://florianjs.github.io/trackarr/guide/getting-started#updating-from-the-admin-panel) • [Roll back](https://florianjs.github.io/trackarr/guide/rollback) • [Troubleshooting](https://florianjs.github.io/trackarr/guide/troubleshooting)

## Under the hood

<img src="doc/public/readme/architecture.webp" width="100%" alt="Browsers, Sonarr and BitTorrent clients reach Caddy over HTTPS. Caddy forwards to the Nuxt website or the Rust tracker. Both use PostgreSQL and Redis.">

<div align="center">

[![Nuxt 4](https://img.shields.io/badge/Nuxt_4-0b1a33?style=for-the-badge&logo=nuxt&logoColor=00DC82)](https://nuxt.com) [![TypeScript](https://img.shields.io/badge/TypeScript-0b1a33?style=for-the-badge&logo=typescript&logoColor=3178C6)](https://www.typescriptlang.org) [![Rust](https://img.shields.io/badge/Rust-0b1a33?style=for-the-badge&logo=rust&logoColor=DEA584)](tracker/README.md) [![PostgreSQL 16](https://img.shields.io/badge/PostgreSQL_16-0b1a33?style=for-the-badge&logo=postgresql&logoColor=8fb8e8)](https://www.postgresql.org) [![Redis 7](https://img.shields.io/badge/Redis_7-0b1a33?style=for-the-badge&logo=redis&logoColor=FF4438)](https://redis.io) [![Docker](https://img.shields.io/badge/Docker-0b1a33?style=for-the-badge&logo=docker&logoColor=2496ED)](https://www.docker.com)

</div>

## Contributing

<img src="doc/public/readme/contributing.webp" width="100%" alt="Open source: built by its community">

Bug reports, translations and pull requests are welcome. [CONTRIBUTING.md](CONTRIBUTING.md) covers the development setup, the tests and how to add a language.

<!-- CONTRIBUTORS:START -->

## 👥 Contributors

Thanks to all our contributors! Sorted by number of commits.

| Avatar | Contributor | Commits |
| :----: | ----------- | :-----: |
| <img src="https://avatars.githubusercontent.com/u/256776133?s=80" width="40" height="40" alt=""> | **[Unidarks](https://github.com/Unidarks)** | 40 |
| <img src="https://avatars.githubusercontent.com/u/184500545?s=80" width="40" height="40" alt=""> | **[Leadernelson](https://github.com/Leadernelson)** | 8 |
| <img src="https://avatars.githubusercontent.com/u/50747004?s=80" width="40" height="40" alt=""> | **[Dim145](https://github.com/Dim145)** | 4 |
| <img src="https://avatars.githubusercontent.com/u/64362443?s=80" width="40" height="40" alt=""> | **[IkiaeM](https://github.com/IkiaeM)** | 3 |
| <img src="https://avatars.githubusercontent.com/u/176767717?s=80" width="40" height="40" alt=""> | **[BalderSKY](https://github.com/BalderSKY)** | 1 |

<!-- CONTRIBUTORS:END -->

## Sponsors

Trackarr is free and open source, and we are open to sponsors. Your support helps with the costs of the project, such as the VPS and servers we rent to test installations, updates and performance under load.

[Sponsor on GitHub](https://github.com/sponsors/florianjs), or [talk to us on Discord](https://discord.gg/pC5J6aPmsU) to help in another way, for example with server time or hosting credit.

<details>
<summary>Crypto addresses</summary>

<img src="doc/public/readme/crypto/bitcoin.svg" width="20" height="20" align="top" alt=""> **Bitcoin**

```text
bc1qaka8u90wdvwnzqkk6nn5taxc7f9fv3cdhdyad5
```

<img src="doc/public/readme/crypto/lightning.svg" width="20" height="20" align="top" alt=""> **Lightning**

```text
trackarr@cake.cash
```

<img src="doc/public/readme/crypto/monero.svg" width="20" height="20" align="top" alt=""> **Monero**

```text
45WLthgtZFQZVqDuWspyb9BksbKYND18tRWiHyfkWhkNPXjsyxMMyaNSKEzmb1fosP9fpsev2H2KfDPmTEHsvTQ89ixGodv
```

<img src="doc/public/readme/crypto/solana.svg" width="20" height="20" align="top" alt=""> **Solana**

```text
864bH1F54cHfDYQ72RLUdxTrivXizd26yLaz7Z8pBAFu
```

<img src="doc/public/readme/crypto/tron.svg" width="20" height="20" align="top" alt=""> **Tron (TRX)**

```text
TF4LhiyE4QcSS2c5fD1PTRGR6NP49TK31o
```

</details>

## License

[MIT](LICENSE), by [Florian ARGAUD](https://florianargaud.com)
