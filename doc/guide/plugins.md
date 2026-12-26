# Built-in plugins

Open **Administration → Plugins**. Choose **Set up**, preview the result, save, and enable the switch. Saving a new configuration leaves the plugin disabled. Existing sites keep their homepage. No external code is downloaded.

## Shoutbox and quests

Use **Edit** beside either switch for its detailed settings. Both admin screens use the same setting. The editor shows fictional chat messages and sample quests. Previewing a page cannot post a message or claim a reward.

| Tool | When no setting exists | What happens when paused |
| --- | --- | --- |
| Shoutbox | On, except on the demo | Members lose access. Channels, history and placement stay in place. Staff can still manage channels. |
| Seed streaks and quests | Full rewards, subject to trophy and bonus settings | Progress and previous claims stay in the database. Quests stop recording activity. Daily and weekly periods still expire, and gaps can break a streak. |

Quests require trophies. If bonus points are disabled, only trophy rewards are available. Turning quests back on restores the last active mode. An older installation already set to off resumes in full mode if it has no saved preference.

New requests check the database. An open chat clears at its next visible poll. A quiet homepage may wait up to 24 seconds between polls. A background tab waits until it is visible again. Reload to see changes to a menu already on screen.

## Editing safely

The visual editor loads published polls and countdowns through an admin-only preview. It never requests ballots or vote totals. A visitor preview can only show a public launch page. The preview has no write operations. If a block fails to load, use its refresh button to retry.

If another administrator changes a setting while you are editing it, the server refuses to overwrite their changes. Reload the current configuration before applying your own changes. After an upgrade, reload any admin tabs that were already open.

## Polls and events

Use **Open the visual editor** to add **Polls** or **Countdown**, move the block, choose its width and screens, then publish. These settings control placement. Members can access enabled plugin data through the authenticated API even when the block is absent from the homepage. Disable the plugin to stop access. Re-enabling restores the placement and data.

- Each member has one vote in the current poll. Votes are linked to accounts in the database. Members receive aggregate counts and their own choice. The preview cannot vote. Replacing the question or answers starts a new poll and clears previous votes after confirmation.
- Enter the event time in the browser's local time zone. The countdown disappears when the event starts. Edit the date to reuse the block.

## Before opening

Configure **Launch page** and choose Beacon, Atlas or Eclipse. Set a future opening time. After activation, visitors to the homepage see `/launch`. Existing members can still sign in. This is a welcome page for visitors, not a maintenance mode.

With reservations off, new registrations stay closed until launch. With reservations on, **Administration → Settings → Registration** still decides who may register. Open registration or enable invitations to show the reservation button. A reservation consumes any invitation and creates a real account without a session. The member signs in with the same credentials once the countdown ends. Payment and account holds still apply. The payment grace period starts at opening.

Moving the opening time reschedules pending accounts. Disabling the launch page opens them immediately. A later launch never locks previously active members. The normal registration policy resumes at the deadline.

## Upgrade notes

The registry uses the existing `shoutbox_enabled` and `streaks_mode` settings. It writes no duplicate entries in `site_plugins`. The optional `streaks_resume_mode` key records the previous mode on pause. Older versions ignore that key. For rollback, note the current mode, follow the reservation precautions below, then restore the previous web and tracker versions together. Keep the existing settings, messages, activity and claims. Recheck both switches after restarting the replicas.

Apply the guarded database migration before starting updated web and tracker processes. Upgrade all replicas before enabling reservations. Older servers do not enforce the reservation timestamp. Let outstanding reservations open before rolling back.
