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

Members can watch or listen to a release on its page, without downloading it first. The player starts disabled. Before you turn it on, read what it [costs in ratio](./media-player.md#choose-what-playback-costs) and what it [needs from the server](./media-player.md#check-the-server).

## Change a username

To let members rename themselves, enable bonus points and add a **Username change** item in **Administration → Bonus**. Set the price for one change. Administrators can use the item for free.

To rename another member for free, open their profile and select **Edit**. This works even when the shop is disabled. Tell the member which username to use at their next sign-in.

## Give freeleech tokens

A member spends a token on one torrent. Until it expires, their downloads there do not count and the minimum ratio does not block them.

- **Give them yourself** in **Settings > Global freeleech**, to one member or to every active member, or from a member's profile. This page also sets how long a token lasts (7 days by default).
- **Let members earn them** as a reward for daily or weekly quests and for streak milestones. Quests give no tokens in **Trophies only** mode, or while bonus points are off.
- **Sell them** as an item in the bonus shop.

A token cannot be used during a global freeleech, so that nobody wastes one.

## Download every torrent file

**Settings > Torrent files (ZIP)** downloads the `.torrent` file of every published torrent at once, for example to add them all to a seedbox. Pending and withdrawn torrents are left out. A large catalogue is split into several ZIP files.

Each file contains **your own passkey**, like a normal download: the traffic counts on your account, and anyone who gets the ZIP can use your passkey. Keep it private, and reset your passkey if it leaks. The audit log records each download.

If a stored file cannot be read, the ZIP lists it in `skipped.txt`.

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
