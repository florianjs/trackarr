# Trackarr glossary

Start with three pieces. A **tracker** helps people find one another. A **torrent** tells your app which files to expect. A **client** moves the data between people.

## Downloads and sharing

| Term | What it means |
| --- | --- |
| BitTorrent client | The app on your computer or server that downloads, verifies and shares files. |
| `.torrent` file | A small file describing the content and how to reach the tracker. On Trackarr it includes a personal address. |
| Announce | A check-in from your client. It reports progress to the tracker and can return peers to connect to. |
| Passkey | A private value in your announce address that identifies your account. Keep it out of screenshots. |
| Peer | A client participating in a transfer. Other peers can see your network address when you connect. |
| Swarm | All the peers sharing a specific torrent. |
| Seeder | A peer with a complete copy that can upload pieces to others. |
| Leecher | A peer still missing some pieces. It can already upload the ones it has. |
| Reseed | Start sharing a complete copy again so other members can finish. |
| Info hash | An identifier for a torrent's description of its contents. Two releases can have the same title and different hashes. |

Ready to try it? [Download your first torrent](./members.md).

## Community rules

- **Ratio** compares credited upload with counted download. [See the calculation](./seeding.md).
- **Freeleech** lets you download without adding those bytes to your counted download total.
- **Hit & Run** means a completed download has yet to meet the site's required seed time. Check your community's rules.
- **Cross-seeding** means [sharing the same files on multiple trackers](./cross-seed.md). Each tracker provides a separate torrent.

## Running a tracker

- **Catalogue** means the listings a tracker offers. **Metadata** describes the files in a listing, such as names and sizes.
- **Federation** lets [independent sites offer listings to one another](./federation.md). Each partner reviews incoming proposals.
- A **warrant canary** is a [dated statement from staff](./warrant-canary.md) that expires unless someone renews it.
- **Panic mode** is an [emergency action](./panic-mode.md) that encrypts selected data and interrupts normal use of the tracker.
