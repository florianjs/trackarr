# Moderation and reports

Moderators review what enters the catalogue and respond to concerns from members. Apply the community's published rules consistently and explain what someone can do to fix a problem.

## Review a pending upload

1. Open **Moderation → Pending Torrents**. Select the title to read the listing. Check the source, category, file names and description against your rules.
2. Look for an existing copy. A proposal marked **Federation** came from a partner. It still needs a local decision and may have no local seeders.
3. Choose **Approve** if the listing belongs in the catalogue. Otherwise choose **Reject** and enter a specific reason. For example, “This recording is already listed under Audio. Please add the missing track details to that listing.”
4. Refresh the queue. For an approval, check the listing in the local catalogue.

## Change the owner of a torrent

An administrator can move a torrent to another member, for example when an uploader leaves. Open the listing, select **Change owner** and enter a username or user ID.

- The new owner can edit and delete the torrent. It counts as their upload, including for [automatic roles](./roles.md), which are recalculated for both members.
- Points and activity already earned stay with the previous owner. If the torrent is still pending, the upload bonus goes to the new owner on approval.
- The previous owner follows the same ratio and seeding rules as any other member on this torrent.
- Banned or deleted accounts cannot receive a torrent. Listings imported through [federation](./federation.md) have no owner to change.

To move several torrents to the same member, select them on one page of the catalogue and choose **Change owner**. Review the titles and enter the new owner's username or ID. Trackarr skips imported listings and torrents the member already owns. The result shows how many moved and how many were skipped.

Each selection uses one request from the shared admin limit of 30 requests per minute per IP address. The admin log records the previous and new owner for each changed torrent.

## Merge releases

Trackarr already links releases that share an IMDb, TMDB or TVDB identifier. Merge them by hand when it missed some, or to keep one line per title in the torrent list.

1. In **Torrents**, tick at least two published releases.
2. Choose the title shown for the group, then select **Merge**.

The list shows one line with the number of versions. Its page lists the others under **Available versions**. A search or a filter that only matches another version shows that version instead. Each release keeps its own page, description, peers and download, and RSS and Torznab still list them all.

To undo, tick the line and select **Split**. Deleting it only deletes the release shown.

Admins can allow this to other members with **Can merge torrents** on their [role](./roles.md).

## Handle a report

Open **Moderation → Reports** and filter for pending reports. Read the original content in context. Keep the reporter's details private.

- If the report is justified, take the appropriate action on the content or member, then select **Resolve**.
- If the report is unfounded or duplicates one already handled, select **Dismiss**.
- If it concerns another staff member, ask an uninvolved administrator to review it.

Closing a report records a decision. Removing a post or banning an account takes a separate action. An administrator can [review the staff log](./security.md#staff-audit-log).

## Review a shared address

Two people can share an internet connection at home, at work or on a mobile network. An address match alone cannot establish that they are the same person.

In **Moderation → IP appeals**, read the explanation and compare the linked accounts. **Approve and exempt** lifts the hold and exempts the account from future checks. **Reject** keeps the hold in place and allows another appeal.

A hold restricts the website, feeds and Torznab. Existing torrents may still announce. Read [community safeguards](./safeguards.md) before escalating to a ban.

## Check a seeding complaint

Review **Moderation → Hit & Run** against your site's required seed time. Check the completion and allow time for the client's next update. Ask for the torrent title and status message. Keep private announce links and passkeys out of reports. Share the [seeding guide](./seeding.md) if the member needs help.
