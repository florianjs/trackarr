# Media player

Members can play audio and video on a torrent page, without downloading the release first. The site reads the file from its seeders, checks every piece and converts formats the browser cannot play.

<picture>
  <source media="(prefers-reduced-motion: reduce)" srcset="/player-intro.webp">
  <img src="/player-intro.gif" width="960" height="400" alt="Trackarr intro: a lighthouse under a full moon, with the arms of the Kraken rising from the sea." style="width: 100%; height: auto; border-radius: 12px;">
</picture>

::: tip Try it now
Create an account on the [live demo](https://trackarr.florianargaud.com/), then open [ALMA and Chajnantor](https://trackarr.florianargaud.com/torrents/c013a5877cf7908aca5c9a6ed2489744b1e930a9) and select **Media player**. The film is by ESO, under CC BY 4.0, and costs nothing in ratio.
:::

## Play a release

1. Open an approved release and select **Media player**, next to **Download**. The player takes the place of the banner.
2. Check the amount that will count toward your ratio. For a season or an album, pick the file first.
3. Select **Play**. The Trackarr intro plays once per browser tab, and you can skip it.

<Screenshot name="player" caption="The player, with its controls over the picture and subtitles on." />

The controls fade while the video plays. Move the pointer or tap the picture to bring them back. Audio and subtitle menus appear when the file has tracks to choose from. Drag the timeline to jump anywhere, even past the part already loaded.

**Cast** opens the browser's remote playback chooser where supported. If your device cannot access a signed-in stream, try casting the browser tab instead. Safari and iPhone cannot cast a film that is being converted.

The keyboard works while the player is selected:

| Key | Action |
| --- | --- |
| <kbd>Space</kbd> or <kbd>K</kbd> | Play or pause |
| <kbd>J</kbd> and <kbd>L</kbd> | Back or forward 10 seconds |
| <kbd>←</kbd> and <kbd>→</kbd> | Back or forward 5 seconds |
| <kbd>↑</kbd> and <kbd>↓</kbd> | Volume |
| <kbd>M</kbd> | Mute |
| <kbd>F</kbd> | Full screen |

## Turn it on

Go to **Administration → Settings → Media player**. Playback starts disabled. Turn it on and save to let members play audio and video on approved torrent pages. The optional Trackarr intro plays once per browser tab. Members can skip it, and browsers set to reduce motion skip it automatically.

## Choose who can watch

Every member can use the player by default. To reserve it for some roles, such as VIP or Uploaders:

1. Go to **Administration → Roles** and edit **Members without a role**. Turn off **Media player**.
2. Edit each role. Keep **Media player** on for the roles that can watch, and turn it off for the others.

Members without access no longer see the player on torrent pages. If a member loses access during playback, the site stops sending the file at its next check, about every 15 seconds. The browser can still play what it had already loaded. Staff can always use the player.

## Choose what playback costs

Choose how much to add to the member's downloaded total. Set the rate to 100%, choose a percentage from 1 to 99, or leave playback free. Global freeleech takes priority. The minimum ratio applies to paid playback at the start, with the usual uploader exemption.

- **Pieces read** counts each verified piece once per session, including buffering. Only bytes in the selected file count. Seeking back or switching tracks in the same session does not charge those pieces again.
- **Whole file** counts the selected file once when streaming starts, even if the viewer stops early. For a season, only the chosen episode counts.

Browsing files and probing tracks are free. Starting a new session resets the count. Streaming does not create a completed download, a seed time obligation or a new peer in the swarm.

## Check the server

Update both the web app and the Rust tracker. Docker includes FFmpeg. For a manual installation, put FFmpeg 7.1 or later with libx264, AAC and ffprobe on the web server's PATH. Keep the tracker internal API private and set the same `TRACKER_INTERNAL_TOKEN` on both services.

The tracker connects to a public seeder over plain BitTorrent v1 TCP on a port of 1024 or higher. Peers see the tracker's outgoing IP address. A seeder behind NAT with no forwarded port, one requiring encrypted connections or one accepting only UDP will not work. The production Compose file adds a dedicated outbound bridge for this traffic. No extra port needs to be published.

Everyone who watches the same release from the same seeder shares one connection, because qBittorrent accepts a single one per IP address. It stays open for a minute after the last viewer leaves. Transmission accepts new peers only every 10 seconds, so playback can take a little longer to start with it.

The web app verifies each piece and keeps a small RAM cache per player. Compatible files support HTTP ranges. Other formats require live encoding to H.264 and AAC, up to 1080p. Budget for CPU and traffic in both directions. Each web process allows six sessions, one per member, expiring after five idle minutes or eight hours in total. With multiple instances, route a member's media requests to the same web process. Keep the tracker and its seeder on the same site.

## If playback fails

| What you see | What to check |
| --- | --- |
| No **Media player** button | The player is off, or the release is not approved yet. |
| Your ratio is below the minimum | Paid playback follows the minimum ratio. Lower the rate or make playback free. |
| No playable files | The torrent has no audio or video file that the player recognizes. |
| Playback unavailable | Check that a seeder is online and reachable from the tracker, as described in [Check the server](#check-the-server). |

## Test a demo seedbox

Playback defaults to 0% on the demo. Administrators can still change this rate. In demo mode only [ALMA and Chajnantor](https://www.eso.org/public/videos/eso9928a/) can play. Credit **ESO**, [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). The silent film was converted to H.264 in MKV with added English and French subtitles. The repository contains its torrent metadata. The operator supplies the matching `ALMA-ESO.mkv` (9,831,862 bytes) on the seedbox.

1. Enable the player. Use **Add the film and download my .torrent** in the same admin panel. Keep that file private because it contains your passkey.
2. Add the torrent stopped to the folder containing the MKV, force a recheck and start seeding at 100%. The info hash is `c013a5877cf7908aca5c9a6ed2489744b1e930a9`.
3. Follow the ALMA link in the demo banner as a signed-in member, check the displayed charge and select **Play**. Try changing subtitles and seeking. Ordinary torrent downloads stay disabled on the demo.
