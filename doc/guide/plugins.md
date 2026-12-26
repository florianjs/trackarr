# Built-in plugins

Open **Administration → Plugins**. For polls, countdowns and launch pages, choose **Set up**, preview the result, save, then enable the switch. Other tools use their existing settings. Existing sites keep their homepage. No external code is downloaded.

## Shoutbox and quests

Use **Edit** beside either switch for its detailed settings. Both admin screens use the same setting. The editor shows fictional chat messages and sample quests. Previewing a page cannot post a message or claim a reward.

| Tool | When no setting exists | What happens when paused |
| --- | --- | --- |
| Shoutbox | On, except on the demo | Members lose access. Channels, history and placement stay in place. Staff can still manage channels. |
| Seed streaks and quests | Full rewards, subject to trophy and bonus settings | Progress and previous claims stay in the database. Quests stop recording activity. Daily and weekly periods still expire, and gaps can break a streak. |

Quests require trophies. If bonus points are disabled, only trophy rewards are available. Turning quests back on restores the last active mode. An older installation already set to off resumes in full mode if it has no saved preference.

A pause stops new quest activity when each tracker receives the settings update. If that notification is missed, a healthy tracker refreshes settings every 30 seconds. Activity already accepted by the tracker still counts, even when it reaches the database after the pause.

New requests check the database. An open chat clears at its next visible poll. A quiet homepage may wait up to 24 seconds between polls. A background tab waits until it is visible again. Public menu hints can lag a remote change by two seconds. Reload to see changes to a menu already on screen.

## Watchlists, Telegram and artwork

These tools have no homepage block. Use the switches on the Plugins page.

- **Private watchlists** start enabled. Pausing hides the menu entry and bookmark buttons and stops access to the page, API and private RSS feeds. Members keep saved torrents, followed uploaders and read timestamps. The link opens your own list.
- **Telegram** starts off. Set `TELEGRAM_BOT_TOKEN` on the server and save a channel in **Settings → Telegram**. Give the bot permission to post there. The test button sends a real message even when automatic posting is off. Check the destination before confirming activation. Resuming or changing channels skips older releases, including any published during a pause.
- **Artwork enrichment** starts with both formats off. Open **Integrations** to configure TMDb and select posters, landscape covers or both. Saving a selection allows scans immediately unless scans are paused. The plugin switch pauses manual and automatic scans between releases. Resuming keeps the selected formats, local images, progress, hourly limit and credit settings. TMDb receives the requested IDs and the server's IP address.

If a credential is removed while a switch is on, a warning shows what is missing. Turn off the switch to prevent work from resuming when the credential returns. Opening the plugin list never sends a test post or contacts TMDb.

## News and guides

In **News & guides**, edit the two sections independently. **News** is a member homepage block. Use the visual editor to place it. **Seeding & rescue** displays its own guide at `/rescue`, above the list on small screens. You can use either section alone.

Choose the default language for each section, then add translations as needed. Select text and use the link button to add a site path or an HTTPS link. Remove a translation to fall back to the default. Save both sections together. Review before saving because changes to an enabled plugin take effect immediately. The preview uses fictional releases and cannot follow links or initiate a request.

Pausing the plugin hides both articles and preserves their contents. The underlying rescue list remains available to signed-in members. It shows up to 20 active staff calls with the member's own uploads first. Link to `/rescue` from the site menu if you want a permanent shortcut.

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

## Upgrade notes

Watchlists use the optional `watchlist_enabled` setting. Upgrade all web replicas before pausing watchlists. Older versions ignore it and allow access again. Telegram and artwork keep their existing settings and require no data migration.

The registry uses the existing `shoutbox_enabled` and `streaks_mode` settings. It writes no duplicate entries in `site_plugins`. The optional `streaks_resume_mode` key records the previous mode on pause. Older versions ignore that key. For rollback, note the current mode, follow the reservation precautions below, then restore the previous web and tracker versions together. Keep the existing settings, messages, activity and claims. Recheck both switches after restarting the replicas.

Back up the database and uploads. Apply the guarded database migration `0061_site_plugins.sql` before starting **any** updated web, worker or tracker process. Drain old web processes, trackers and background workers before activating the launch page, even when reservations are off. Older servers ignore the launch policy and may admit members immediately. Never mix versions for panic activation or recovery.

### Before rolling back

1. Block all new registrations including invitations at the ingress and drain in-flight signups. Freeze launch changes and wait for existing reservations to open. Disable Launch on the current release. Keep admissions closed until rollback is complete.
2. With Launch disabled, verify again that no pending reservations remain and **every** reserved account subject to payment cleanup has paid or completed its full grace period measured from opening. Let the current watcher finish reconciliation. If any invoice is unresolved, postpone rollback. The older watcher counts from signup and may delete accounts early.
3. Finish any panic recovery on the same compatible release that encrypted the database. Verify plugin settings and poll results before proceeding. Before 2.5.4, an older restore endpoint clears the recovery metadata while leaving plugin data encrypted. From 2.5.4 on, it refuses and changes nothing. Install 2.5.4 before upgrading, and roll back to 2.5.4 rather than an earlier version. If recovery is pending, keep all older processes offline.
4. Stop all writers and take a fresh backup including the appearance setting and referenced uploads. Older editors can discard the entire homepage when they encounter new section IDs, even hidden ones. Keep appearance, theme and image writes disabled throughout rollback. If you need those writes, prepare a compatible layout on a copy first and retain the original layout and files for the next upgrade.
5. Repeat the final reservation and payment checks after writers stop. If interrupted, restart from step 1. Only then switch all services together. On re-upgrade, verify the original layout and media against the backup before reopening the editors. If an older version edited the quest rules, explicitly select the intended reward mode in the detailed settings before resuming quests. The switch rejects an outdated resume preference.
