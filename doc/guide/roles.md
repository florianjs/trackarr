# Roles and permissions

Use a member role to control what someone can contribute. Grant staff access separately when someone needs to make decisions about other members or the site.

## Choose the right access

| Access | What it allows |
| --- | --- |
| Member | Download permitted releases. A custom role can control uploads, invites, forum topics, replies, comments, bounties and the media player. |
| Moderator | Review pending torrents and reports, handle appeals, mute or ban ordinary members. |
| Administrator | Manage settings, registration, roles, staff access, account changes and federation. Admins can also moderate. |

A role named “Moderator” is still a member role. Staff bypass the member permission checks. To change staff powers, change the person's staff access.

## Create a member role

Suppose you want to recognize contributors after five approved uploads totaling at least 2 GiB.

1. Open **Administration → Roles → Create New Role**. Give the role a name and a color.
2. Review every permission. Keep **Can bypass moderation** off if a moderator should still check each upload.
3. Turn on **Automatic assignment**. Enter 5 for uploads and 2 for total approved size. Set a higher priority if this role should win over another eligible role.
4. Select **Create**. Use **Users** next to the role to check who has it.

<Screenshot themed name="roles" caption="Contributors need five approved uploads totaling at least 2 GiB. Staff still review their uploads." />

**Can merge torrents** is off by default. It lets members with this role group published releases in the torrent list, like moderators can. See [merge releases](./moderation.md#merge-releases).

Both conditions must be met. Trackarr counts the size of approved releases, separate from the bytes a member has seeded. Manual assignments stay in place when automatic rules run. For a one-off assignment, open the member under **Administration → Users** and select **Roles**.

## Give new members a role

Under **Administration → Roles**, choose a role in **Role for new members**. Every account created from then on gets it, with or without an invite. Existing members do not change, even if you choose another role later.

Automatic rules can still promote these members. If they no longer meet any rule, they return to the role they got at sign-up. Deleting that role leaves them without a role and clears the setting.

## Appoint a staff member

1. Confirm the username and agree on responsibilities. Use a moderator for [queue and report review](./moderation.md).
2. Ask the person to set up [two-factor authentication](./two-factor.md). If you require it for staff, they need it before they can use staff tools.
3. From **Administration → Users**, open the member's role controls and grant the intended staff access. Check the account and [audit log](./security.md#staff-audit-log) afterwards.

Moderators cannot sanction other staff. An admin must demote another admin before banning or deleting that account. Staff cannot use these profile controls on themselves.

## When someone leaves

Reassign open reviews, scheduled renewals and recovery duties. Remove staff access and check any manually assigned member role. Have the server owner review separate access to the host, backups and monitoring.
