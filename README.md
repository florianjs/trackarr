<div align="center">

<a href="https://florianjs.github.io/trackarr/">
  <picture>
    <source media="(prefers-reduced-motion: reduce)" srcset="doc/public/trackarr.webp">
    <img src="doc/public/trackarr.gif" width="100%" alt="Trackarr — Run a private BitTorrent tracker on your server and invite your community to share.">
  </picture>
</a>

**[Live demo](https://trackarr.florianargaud.com/)**　·　**[Install](#install-on-linux)**　·　**[Documentation](https://florianjs.github.io/trackarr/)**　·　**[Discord](https://discord.gg/bbbkCPkdRk)**

</div>

<a href="https://github.com/florianjs/trackarr/releases/tag/v2.3.0">
  <img align="right" width="38%" src="doc/public/releases/v2.3.0.webp" alt="Trackarr v2.3.0 — Brineborn Cartographer release notes">
</a>

**Trackarr** is a self-hosted BitTorrent tracker for private communities. You decide who can join, what gets listed and how members earn credit for seeding.

**New in 2.3** · Use the [visual editor](https://florianjs.github.io/trackarr/guide/appearance.html#visual-editor) to rearrange the home page and menus. Start with one of eight templates and preview it on a phone before publishing.

<br clear="both"><br>

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="doc/public/screens/dashboard.webp">
  <img width="100%" alt="Trackarr member home page with featured releases, seeding stats and the latest additions" src="doc/public/screens/dashboard-light.webp">
</picture>

## Inside Trackarr

- **Build a catalogue.** Turn a folder into a release with the [upload assistant](https://florianjs.github.io/trackarr/guide/upload-assistant.html), compare editions and [cross-seed](https://florianjs.github.io/trackarr/guide/cross-seed.html) files you already have.
- **Run your community.** Invite members, review uploads and set sharing rules. Members can pool points to request a release or ask for help in the forum.
- **Connect your tools.** Follow a personal RSS feed or search from Prowlarr, Sonarr and Radarr with [Torznab](https://florianjs.github.io/trackarr/integrations/torznab.html).
- **Share selected listings.** The [federation pilot](https://florianjs.github.io/trackarr/guide/federation.html) lets two trackers exchange metadata while keeping their accounts and ratios separate.

<details>
<summary>Explore the catalogue, release pages, profiles and admin dashboard</summary>

| Catalogue | Release editions |
| --- | --- |
| [![Search and filter torrents](doc/public/screens/torrents.webp)](doc/public/screens/torrents.webp) | [![Compare editions](doc/public/screens/torrent.webp)](doc/public/screens/torrent.webp) |
| **Member profile** | **Admin dashboard** |
| [![Profile and trophies](doc/public/screens/profile.webp)](doc/public/screens/profile.webp) | [![Activity and moderation queue](doc/public/screens/admin.webp)](doc/public/screens/admin.webp) |

The screenshots use fictional accounts. The [live demo](https://trackarr.florianargaud.com/) has downloads disabled.

</details>

## Install on Linux

You need a Linux server with `sudo`, a public IPv4 address and a domain. Point the site, announce and monitoring hostnames at the server. Check the [DNS examples and prerequisites](https://florianjs.github.io/trackarr/guide/getting-started.html) before running the installer.

```bash
curl -fsSL https://raw.githubusercontent.com/florianjs/trackarr/main/scripts/install.sh -o install.sh
less install.sh
sudo bash install.sh
```

**Register the first account immediately.** It becomes the administrator. Save the recovery details, [set up backups](https://florianjs.github.io/trackarr/guide/backup-restore.html) and [invite your first members](https://florianjs.github.io/trackarr/guide/invitations.html).

Already running Trackarr? [Update your instance](https://florianjs.github.io/trackarr/guide/getting-started.html#updating) · [Check server capacity](https://florianjs.github.io/trackarr/guide/test-your-server.html) · [Troubleshoot](https://florianjs.github.io/trackarr/guide/troubleshooting.html)

## Contribute

Trackarr pairs a Nuxt web app with a [Rust tracker](tracker/README.md), PostgreSQL and Redis. See the [contributing guide](CONTRIBUTING.md) to run it locally, test a change or help translate the interface.

[Report a bug](https://github.com/florianjs/trackarr/issues/new/choose) · [Report a vulnerability privately](SECURITY.md) · [MIT license](LICENSE)

<details>
<summary>Meet the contributors</summary>

<!-- CONTRIBUTORS:START -->

## 👥 Contributors

Thanks to all our contributors! Sorted by number of commits.

| Avatar | Contributor | Commits |
| :----: | ----------- | :-----: |
| <img src="https://avatars.githubusercontent.com/u/50747004?s=80" width="40" height="40" alt=""> | **[Dim145](https://github.com/Dim145)** | 4 |
| <img src="https://avatars.githubusercontent.com/u/64362443?s=80" width="40" height="40" alt=""> | **[IkiaeM](https://github.com/IkiaeM)** | 3 |
| <img src="https://avatars.githubusercontent.com/u/184500545?s=80" width="40" height="40" alt=""> | **[Leadernelson](https://github.com/Leadernelson)** | 3 |
| <img src="https://avatars.githubusercontent.com/u/176767717?s=80" width="40" height="40" alt=""> | **[BalderSKY](https://github.com/BalderSKY)** | 1 |

<!-- CONTRIBUTORS:END -->

</details>
