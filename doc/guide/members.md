# Your first download

Trackarr lists the torrents available in your community. A separate BitTorrent app, such as qBittorrent, downloads the files from other members.

![A coastal town and its harbor at night](/art/port.webp)

## Join your community

Use the address the community gave you. Each tracker has its own accounts, even when two sites share listings. The public Trackarr demo disables downloads.

1. Register with a username and password. If prompted, use your [invitation code](./invitations.md). A closed community may be accepting no new members.
2. Save your login details. Trackarr has no email password reset. Set up [two-factor authentication](./two-factor.md) and save your recovery codes.
3. Read the community rules, especially how long to keep sharing after you finish.

## Choose a torrent

Open **Torrents** and search by title. Check the category, size and number of **seeders**. A seeder has a complete copy. See the [glossary](./glossary.md) for other terms you’ll see in your client. For a first download, pick something small that you have permission to download and that has at least one seeder.

<Screenshot name="torrents" caption="Compare listings in the catalogue before opening a torrent." />

## Watch or listen in the browser

When the [media player](./admin.md#enable-the-media-player) is enabled, open it next to **Download**. Select the file and check the amount that will count toward your ratio before you press **Play**. Some sites count the entire file at the start. On others, buffering counts along with what you watch.

Choose an audio track or subtitles when available. For converted video, use the timeline below the picture to jump beyond the buffered part. **Cast** opens the browser's remote playback chooser where supported. If your device cannot access a signed-in stream, try casting the browser tab instead.

## Keep a watchlist

If the site has paused watchlists, your saved items and subscriptions will return when the feature is enabled again.

Select the bookmark on a listing to save it for later, or **Follow** on an uploader's profile. **Watchlist**, in the menu, shows your saved torrents and the latest uploads of the people you follow, with a count of what is new since your last visit. Only you can see it.

**Copy RSS link** gives you a feed of new uploads from the uploaders you follow. The link contains your passkey, so keep it private. The feed stops showing an uploader who makes their profile private or hides their uploads.

## Mention someone

Type `@` and the first letters of a name in the shoutbox or in a comment, then pick the member. The bell in the top bar tells them, on every page.

- Up to 5 members per message. A member who blocked you is not told.
- Staff can write `@all` in the shoutbox to tell everyone who can read the channel.
- In a private message, `@name` is only a link to the profile.

## Open the file in your client

1. Open the listing and select **Download**. You get a small `.torrent` file with instructions for your app.
2. Open that file in your BitTorrent app. Choose where to save the contents and start the transfer.
3. When progress reaches **100%**, leave the torrent running. Your app can now send pieces to others. This is called [seeding](./seeding.md).

::: warning Keep your download personal
The file contains your private tracker address and passkey, which identify your account. Share the listing page with another member so they can download their own copy. Keep the file and announce URL private.
:::

## If nothing downloads

| What you see | What to try |
| --- | --- |
| Zero seeders | Wait for a complete source or check the community's reseed requests. |
| A passkey error | Sign in to the correct tracker and download a fresh copy. [Rotate the key](./anti-cheat.md#one-click-passkey-rotation) if it leaked. |
| A low ratio warning | Keep sharing existing downloads. Check [how credit works](./seeding.md). |
| An account hold | Explain any shared connection on the appeal page. Staff [review the appeal](./moderation.md#review-a-shared-address). |

Already have the files? [Check the local copy and resume seeding](./cross-seed.md). To publish a new release, use the [upload assistant](./upload-assistant.md).
