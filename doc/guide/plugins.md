# Built-in plugins

Open **Administration → Plugins**. For polls, countdowns and launch pages, choose **Set up**, preview the result, save, then enable the switch. Other tools use their existing settings. Existing sites keep their homepage. No external code is downloaded.

## Shoutbox and quests

Use **Edit** beside either switch for its detailed settings. Both admin screens use the same setting. The editor shows fictional chat messages and sample quests. Previewing a page cannot post a message or claim a reward.

| Tool | When no setting exists | What happens when paused |
| --- | --- | --- |
| Shoutbox | On, except on the demo | Members lose access. Channels, history and placement stay in place. Staff can still manage channels. |
| Seed streaks and quests | Full rewards, subject to trophy and bonus settings | Progress and previous claims stay in the database. Quests stop recording activity. Daily and weekly periods still expire, and gaps can break a streak. |

Quests require trophies. If bonus points are disabled, only trophy rewards are available. Turning quests back on restores the last active mode. An older installation already set to off resumes in full mode if it has no saved preference.

Before turning a feature off, the confirmation lists where members see it: the homepage, published pages and the menu. Pages with a visibility condition on that feature are listed too. For the launch page, it shows how many reservations are pending. Changing the opening date asks for the same confirmation.

A pause stops new quest activity when each tracker receives the settings update. If that notification is missed, a healthy tracker refreshes settings every 30 seconds. Activity already accepted by the tracker still counts, even when it reaches the database after the pause.

New requests check the database. An open chat clears at its next visible poll. A quiet homepage may wait up to 24 seconds between polls. A background tab waits until it is visible again. Public menu hints can lag a remote change by two seconds. Reload to see changes to a menu already on screen.

### Announce new torrents

In **Administration → Shoutbox**, choose a channel under **Announce new torrents in**. It is off by default. Each torrent gets one message with a link and the uploader's name, within a minute of its approval. A large bulk approval takes longer: ten messages a minute. Anyone who can read the channel sees it.

- The name, link and uploader are read each time the chat loads. If a torrent is withdrawn, its message disappears, within about a minute in a chat already open. The uploader's name is left out for members when their profile or uploads are private.
- Torrents published while the shoutbox is off, or before you choose the channel, are never announced. After an outage, only the last 24 hours are.
- Staff can delete an announcement, and it does not come back. Members can react to it but not reply.

## Watchlists, Telegram and artwork

These tools have no homepage block. Use the switches on the Plugins page.

- **Private watchlists** start enabled. Pausing hides the menu entry and bookmark buttons and stops access to the page, API and private RSS feeds. Members keep saved torrents, followed uploaders and read timestamps. The link opens your own list.
- **Telegram** starts off. Set `TELEGRAM_BOT_TOKEN` on the server and save a channel in **Integrations → Telegram**. Give the bot permission to post there. Both screens use the same activation setting. The test button sends a real message even when automatic posting is off. Check the destination before confirming activation. Resuming or changing channels skips older releases, including any published during a pause.
- **Artwork enrichment** starts with both formats off. Open **Integrations → Metadata** to configure TMDb and select posters, landscape covers or both. Saving a selection allows scans immediately unless scans are paused. The plugin switch and the scan controls in Metadata pause or resume the same manual and automatic processing between releases. A pause keeps the selected formats, local images, progress, hourly limit and credit settings. TMDb receives the requested IDs and the server's IP address.

If a credential is removed while a switch is on, a warning shows what is missing. Turn off the switch to prevent work from resuming when the credential returns. Opening the plugin list never sends a test post or contacts TMDb.

## News and guides

In **News & guides**, edit the two sections independently. **News** is a member homepage block. Use the visual editor to place it. **Seeding & rescue** displays its own guide at `/rescue`, above the list on small screens. You can use either section alone.

Choose the default language for each section, then add translations as needed. Select text and use the link button to add a site path or an HTTPS link. Remove a translation to fall back to the default. Save both sections together. Review before saving because changes to an enabled plugin take effect immediately. The preview uses fictional releases and cannot follow links or initiate a request.

Pausing the plugin hides both articles and preserves their contents. The underlying rescue list remains available to signed-in members. It shows up to 20 active staff calls with the member's own uploads first. Link to `/rescue` from the site menu if you want a permanent shortcut.

## Custom pages

Use **Pages** in the visual editor or under **Administration**. Choose **Create** to start with a blank page, Cinema or Community. The presets are editable starting points. Cinema shows two lists and a poll. Pick the film categories that match your catalogue. Community shows quests, chat and online members. If a plugin is off, the editor keeps its position and the published page closes the gap.

1. Choose a default language. Fill in the title and use a short address like `cinema`. Only lowercase ASCII letters, numbers and single hyphens between words are accepted. The member URL is `/p/cinema`.
2. Choose who can open the page. Members includes all signed-in members, Staff includes moderators and admins, and Admins restricts it to administrators. Everyone needs a valid session. Hiding a link or choosing a screen size changes presentation only.
3. Choose a scene and turn on **Show in menu** if desired. Set a short menu label or leave it blank to use the title. Change the language to translate the labels, titles and text blocks. Missing translations fall back to the default language.
4. Add blocks. Use the up and down buttons with a mouse or keyboard. Two half-width blocks can sit together. At narrow widths they stack in reading order. An unpaired half-width block fills its row.
5. Check the preview role and phone layout. Chat, quests and presence use sample data. Release lists use approved, active catalogue entries. A preview cannot vote, post or earn rewards.
6. **Save draft** keeps changes private. **Publish** updates the page and its menu entry together. Existing URL links remain literal. The generated menu link follows a rename, but bookmarks at the old address stop working. A draft and the live version reserve both addresses until publication.
7. **Duplicate** starts a separate draft with new IDs. Save the copy to keep it. **Unpublish** removes public access and keeps the draft. **Archive** removes the page from the editor and releases its addresses. There is no restore button in this version.

A site can have 50 unarchived pages and each can have 12 blocks. Text and release lists can repeat. Other blocks use their existing site-wide settings and can appear once per page. Publishing an online members block enables the existing two-minute site presence window, even if the homepage has no online block. The recording switch refreshes within 15 seconds. Names respect profile privacy and member blocks. Removing access takes effect on the next request.

### Move a page to another site

**Export** downloads the page open in the editor as a JSON file, unsaved changes included. On another site, or on the same one, **Import** opens it as a new draft. Nothing is saved until you choose **Save draft** or **Publish**, and no existing page is replaced. If the address is taken, a number is added.

The file holds the address, titles, menu label, texts in every language, access, scene, blocks and their conditions. Read it before sharing it: texts written for staff are in it. It never holds what the blocks display, such as guides, polls, chat or the sponsor, which stay on each site. Categories differ between sites, so release lists arrive without them and the editor tells you how many to set.

Each block is checked like in the editor. Blocks this version cannot show are left out and counted. A block whose tool is off stays in place and is marked as disabled. Importing never turns a tool on.

### Release lists

Choose categories and optionally limit results to the last seven days or names containing 4K or 2160p. A category includes its children. Each selection reads up to 60 recent eligible releases. The most and least seeded options rank that selection using current swarm counts. Choose 5 to 20 results, list or poster view, and which details to display. Lists with identical filters share a read within the current request.

If another admin saved first, copy your edits before reloading. A failed block can be retried without publishing a new version. Existing homepage shelves and templates keep their settings.

### Visibility conditions

Open a block and expand **Visibility conditions** to limit who sees it. Five kinds of condition are available. Every one you set must match, and an empty set adds no restriction. They only narrow access: a block stays subject to the page audience and to the permissions of its own plugin.

| Condition | Matches when |
| --- | --- |
| Minimum role | The member has at least this role. |
| Account age | Below: strictly less than this many days since sign-up. At least: that many days or more. A guide for new members uses "below 7". |
| Ratio | Below: strictly under the value. At least: equal or higher. A member with no downloads never counts as below and always counts as at least. |
| Plugin state | The chosen plugin is on, or off. |
| Schedule | From the first instant shown until the second, which is excluded. Dates use your browser's time zone. |

The server checks the conditions on every read, before it loads the block. The page response leaves out hidden blocks and never mentions a condition. If a member's record or a plugin's state cannot be read, the blocks that depend on it stay hidden. An open page keeps what it loaded until the next visit.

The preview uses the role you select and a sample member for age and ratio. Under each hidden block, the editor lists the conditions that did not match.

### Upgrading pages

Apply `0062_site_pages.sql` before updating the web replicas. Finish upgrading all replicas before publishing. Upgrade every replica before saving a visibility condition: older versions refuse the whole page. To roll back, remove visibility conditions from drafts, unpublish pages first, retain the table and return every replica to the previous version. Use the same version for a panic lock and its restore so the page documents are included in both operations.

## Editing safely

The visual editor loads published polls and countdowns through an admin-only preview. It never requests ballots or vote totals. A visitor preview can only show a public launch page. The preview has no write operations. If a block fails to load, use its refresh button to retry.

Polls, countdowns and launch settings reject saves based on an outdated revision. Reload the current plugin configuration before reapplying your edits. Coordinate homepage and general appearance changes with other admins and reload before editing. Publishing an old layout can overwrite newer changes. After an upgrade, reload any admin tabs that were already open.

## Polls and events

Use **Open the visual editor** to add **Polls** or **Countdown**, move the block, choose its width and screens, then publish. These settings control placement. Members can access enabled plugin data through the authenticated API even when the block is absent from the homepage. Disable the plugin to stop access. Re-enabling restores the placement and data.

- Each member has one vote in the current poll. Votes are linked to accounts in the database. Members receive aggregate counts and their own choice. The preview cannot vote. Replacing the question or answers starts a new poll and clears previous votes after confirmation.
- Enter the event time in the browser's local time zone. The countdown disappears when the event starts. Edit the date to reuse the block.

## Before opening

Configure **Launch page** and choose one of eight scenes, a solid colour or a two-colour gradient. Add frosted glass over any background. Set a future opening time. After activation, visitors to the homepage see `/launch`. Existing members can still sign in. This is a welcome page for visitors, not a maintenance mode.

Choose **Image or video** to preview a local JPEG, PNG, WebP, MP4 or WebM up to 10 MB. Adjust the horizontal crop and save. Removing it brings back the theme. The file becomes public while the page is active. Images are converted to WebP. Videos are stored as supplied, including any audio or metadata, so strip private information and audio before uploading. Playback is muted and can be paused. Visitors who prefer reduced motion see the selected scene until they press play.

With reservations off, new registrations stay closed until launch. With reservations on, **Administration → Settings → Registration** still decides who may register. Open registration or enable invitations to show the reservation button. A reservation consumes any invitation and creates a real account without a session. The member signs in with the same credentials once the countdown ends. Payment and account holds still apply. The payment grace period starts at opening.

Moving the opening time reschedules pending accounts. Disabling the launch page opens them immediately. A later launch never locks previously active members. The normal registration policy resumes at the deadline.

## Sponsors

Open **Administration → Plugins → Sponsor**. Upload one JPEG, PNG or WebP up to 2 MB, describe the image, name the sponsor and enter a direct HTTPS link. Use a clean destination without tracking parameters. Trackarr stores a local WebP. Saving for the first time leaves the plugin disabled.

Set the start and end in your browser’s time zone. Select any roles to exclude. Members, moderators and administrators are separate choices here. A matching custom role also hides the placement. Preview the image in the form, then enable the plugin and publish a **Sponsor** block in the page editor. Each page can include it once. The page preview respects the selected audience and schedule and has no live sponsor link.

The server checks access on both the page and the image request. The placement appears from the start up to, but excluding, the end. Pause it to hide it on subsequent requests without losing the image or placement. The plugin adds no analytics requests, tracking cookies, redirects or counters. Clicking the link opens the sponsor’s site directly without a referrer. The destination can see the visitor's connection when they open it.

## Upgrade notes

Watchlists use the optional `watchlist_enabled` setting. Upgrade all web replicas before pausing watchlists. Older versions ignore it and allow access again. Telegram and artwork keep their existing settings and require no data migration.

The registry uses the existing `shoutbox_enabled` and `streaks_mode` settings. It writes no duplicate entries in `site_plugins`. The optional `streaks_resume_mode` key records the previous mode on pause. Older versions ignore that key. For rollback, note the current mode, follow the reservation precautions below, then restore the previous web and tracker versions together. Keep the existing settings, messages, activity and claims. Recheck both switches after restarting the replicas.

Back up the database and uploads. Apply the guarded database migration `0061_site_plugins.sql` before starting **any** updated web, worker or tracker process. Drain old web processes, trackers and background workers before activating the launch page, even when reservations are off. Older servers ignore the launch policy and may admit members immediately. Never mix versions for panic activation or recovery.

Apply `0063_shout_releases.sql` before updating the web replicas, and choose an announcement channel only once every replica is updated. Older versions show announcements as plain messages from the site's oldest admin account, even for a withdrawn torrent, and can mistake one for a staff notice.

Before going back to an older version, choose **Do not announce**, then remove the announcements from the chat:

```sql
UPDATE shout_messages SET deleted_at = now()
WHERE torrent_id IS NOT NULL AND deleted_at IS NULL;
```

Keep the rows: they prevent the same torrents from being announced again after the next update.

### Before rolling back

1. Block all new registrations including invitations at the ingress and drain in-flight signups. Freeze launch changes and wait for existing reservations to open. Disable Launch on the current release. Keep admissions closed until rollback is complete.
2. With Launch disabled, verify again that no pending reservations remain and **every** reserved account subject to payment cleanup has paid or completed its full grace period measured from opening. Let the current watcher finish reconciliation. If any invoice is unresolved, postpone rollback. The older watcher counts from signup and may delete accounts early.
3. Finish any panic recovery on the same compatible release that encrypted the database. Verify plugin settings and poll results before proceeding. Before 2.5.4, an older restore endpoint clears the recovery metadata while leaving plugin data encrypted. From 2.5.4 on, it refuses and changes nothing. Install 2.5.5 before upgrading, and roll back to 2.5.5 rather than an earlier version. If recovery is pending, keep all older processes offline.
4. Stop all writers and take a fresh backup including the appearance setting and referenced uploads. Version 2.5.5 leaves out the blocks it does not know, still shows the rest of the homepage, and keeps the stored page when you change the theme, texts, login layout or images. Do not publish from its homepage editor: that replaces the page without those blocks. Versions before 2.5.5 can discard the entire homepage when they encounter new section IDs, even hidden ones: with them, keep appearance, theme and image writes disabled throughout rollback. If you need those writes, prepare a compatible layout on a copy first and retain the original layout and files for the next upgrade.
5. Repeat the final reservation and payment checks after writers stop. If interrupted, restart from step 1. Only then switch all services together. On a single server, use `sudo ./scripts/rollback.sh v2.5.5 --keep-database`, which keeps everything in the database ([details](./rollback.md#when-the-database-changed)). On re-upgrade, verify the original layout and media against the backup before reopening the editors. If an older version edited the quest rules, explicitly select the intended reward mode in the detailed settings before resuming quests. The switch rejects an outdated resume preference.

For staff sign-in protection, see [staff VPN access](./staff-vpn.md).

## For developers: reacting to a new torrent

Two features react when a torrent becomes visible to members: the shoutbox announcement (`server/utils/shoutReleases.ts`) and Telegram (`server/utils/telegram.ts`). Neither is called by the approval code. Both read the catalogue once a minute, so every way of approving a torrent is covered and a failure never undoes an approval.

| | Shoutbox | Telegram |
| --- | --- | --- |
| Input | Torrent ID. Name, link and uploader are read when shown | Name, category, size and excerpt. Never the uploader, hash or site address |
| Checked before each delivery | Panic mode, shoutbox on, channel still there, torrent approved and active | Panic mode, posting on, same channel, torrent approved and active |
| No duplicates | Unique index on `shout_messages.torrent_id` | List of recent posts saved after each message. A crash between the two can repeat one |
| Retry | Next run, up to 24 hours | Next run, up to 24 hours, after the delay Telegram asks for |
| After a pause | Starts from now | Starts from now |

They share when to run and what counts as published, but not delivery: one is a database write that can be made exactly once, the other a call to an outside service that cannot. A third feature should show what else is common before this becomes an interface.

## For developers: the plugin gallery

The gallery shows every plugin members can see, in each of its states, with the real components and made-up data. It needs no database, Redis or account.

```bash
npx nuxt dev tools/gallery
```

Open `http://127.0.0.1:3400`. Pick a plugin and a state, then a language, the light or dark theme, or a phone width. Voting, posting, claiming a reward and reserving an account work, but only in the memory of that tab. Every request of the site is answered in the browser. Unknown ones are refused, and other hosts are blocked.

Each example has its own address, so a review can link to it or capture it:

```bash
npx playwright screenshot --viewport-size=390,844 --wait-for-timeout=2000 \
  "http://127.0.0.1:3400/stage?plugin=polls&state=long%20question&lang=ar&theme=dark" poll.png
```

Launch designs open at `/launch`, the reservation form at `/auth/register` and the watchlist at `/watchlist`, with the same options. **Open alone** gives the full address of the current example.

The examples are in `tools/gallery/app/utils/examples.ts`. Add one with each new plugin: a test fails if it is missing, or if its settings are not ones an admin could save. The gallery is a separate app that only runs with `nuxt dev`. No file of the site imports it, so it is never in a build or an image. It does not replace the preview in the administration, which reads your real settings through the server.
