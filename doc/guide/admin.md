# Admin handbook

As an administrator, you decide who can join, what members can share and who can act on their behalf. You also need a plan to recover the site if something goes wrong.

![A lighthouse casting its beam over the waves](/art/tower.webp)

## Claim the first account

The first person to register on a new installation becomes the administrator. Open your site's web domain and register **before sharing the address**. If the site already has an account you did not create, stop and check the installation with the server owner.

1. Choose a username and login password. Set a separate **panic password** and save it outside the server. You will need it to [restore encrypted data](./panic-mode.md).
2. Open **Account security** and [set up two-factor authentication](./two-factor.md). Save the recovery codes when they appear.
3. Open **Administration → Dashboard**. Check the tracker status. If it is unavailable, [check the services](./troubleshooting.md#runtime-issues) before inviting anyone.

<Screenshot name="admin" caption="The dashboard shows tracker status, activity and items that need staff review." />

## Prepare for your first members

- **Set the rules.** Explain which content is allowed, how much seeding you expect and how to ask for a review. Make those rules easy to find on your [home page](./appearance.md).
- **Choose who can join.** Start with [one invitation](./invitations.md). Check that the recipient can sign in and find your rules.
- **Decide who handles reports.** Give each staff member their own account. [Choose a role](./roles.md) based on the work they actually do.
- **Arrange recovery.** Agree with the server owner on who checks [monitoring](./monitoring.md), who keeps [backups](./backup-restore.md) and who can restore them.

## Enable the media player

Go to **Administration → Settings → Media player**. Playback starts disabled. Turn it on and save to let members play audio and video on approved torrent pages. The optional Trackarr intro plays once per browser tab. Members can skip it, and browsers set to reduce motion skip it automatically.

Choose how much to add to the member's downloaded total. Set the rate to 100%, choose a percentage from 1 to 99, or leave playback free. Global freeleech takes priority. The minimum ratio applies to paid playback at the start, with the usual uploader exemption.

- **Pieces read** counts each verified piece once per session, including buffering. Only bytes in the selected file count. Seeking back or switching tracks in the same session does not charge those pieces again.
- **Whole file** counts the selected file once when streaming starts, even if the viewer stops early. For a season, only the chosen episode counts.

Browsing files and probing tracks are free. Starting a new session resets the count. Streaming does not create a completed download, a seed time obligation or a new peer in the swarm.

### Server requirements

Update both the web app and the Rust tracker. Docker includes FFmpeg. For a manual installation, put FFmpeg 7.1 or later with libx264, AAC and ffprobe on the web server's PATH. Keep the tracker internal API private and set the same `TRACKER_INTERNAL_TOKEN` on both services.

The tracker connects to a public seeder over plain BitTorrent v1 TCP on a port of 1024 or higher. Peers see the tracker's outgoing IP address. A seeder behind NAT with no forwarded port, one requiring encrypted connections or one accepting only UDP will not work. The production Compose file adds a dedicated outbound bridge for this traffic. No extra port needs to be published.

The web app verifies each piece and keeps a small RAM cache per player. Compatible files support HTTP ranges. Other formats require live encoding to H.264 and AAC, up to 1080p. Budget for CPU and traffic in both directions. Each web process allows six sessions, one per member, expiring after five idle minutes or eight hours in total. With multiple instances, route a member's media requests to the same web process. Keep the tracker and its seeder on the same site.

### Test a demo seedbox

Playback defaults to 0% on the demo. Administrators can still change this rate. In demo mode only [ALMA and Chajnantor](https://www.eso.org/public/videos/eso9928a/) can play. Credit **ESO**, [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). The silent film was converted to H.264 in MKV with added English and French subtitles. The repository contains its torrent metadata. The operator supplies the matching `ALMA-ESO.mkv` (9,831,862 bytes) on the seedbox.

1. Enable the player. Use **Add the film and download my .torrent** in the same admin panel. Keep that file private because it contains your passkey.
2. Add the torrent stopped to the folder containing the MKV, force a recheck and start seeding at 100%. The info hash is `c013a5877cf7908aca5c9a6ed2489744b1e930a9`.
3. Follow the ALMA link in the demo banner as a signed-in member, check the displayed charge and select **Play**. Try changing subtitles and seeking. Ordinary torrent downloads stay disabled on the demo.

## Decide what to delegate

| If someone needs to… | Start here |
| --- | --- |
| Publish their own releases | [Member permissions](./roles.md#create-a-member-role) |
| Review uploads, reports and appeals | [Moderator duties](./moderation.md) |
| Change site settings or appoint staff | [Administrator access](./roles.md#appoint-a-staff-member) |
| Install updates and test recovery | [Server maintenance](./maintenance.md) |

## Make commitments you can keep

Publishing a [warrant canary](./warrant-canary.md) means someone must review it on schedule. [Federation](./federation.md) adds a second responsibility. Review the categories you offer and agree with each partner on how to handle interruptions. Both features can wait while you set up the community.

When members start using the site, follow the [routine checklist](./maintenance.md).
