# Routine checks

Start with this suggested schedule. Adjust it to your community's activity and agree on who covers each check when you are away.

## Each day

- Check **Administration → Dashboard**. If the tracker appears offline, compare the [site and host monitoring](./monitoring.md) before restarting anything.
- Review **Needs review** and assign [uploads, reports and appeals](./moderation.md). Record what still needs attention for the next moderator.
- Check that the latest [backup](./backup-restore.md) completed and that a copy reached storage outside the server. Investigate gaps while an older copy is available.

## Each week

1. Review the [staff audit log](./security.md#staff-audit-log) for unexpected promotions or changes to payment and emergency settings. Confirm anything unfamiliar with the responsible person.
2. Check storage growth and [capacity](./server-costs.md). Review stalled transfers and [fragile swarms](./federation-operations.md#monitor-fragile-swarms) if monitoring is enabled.
3. Look ahead to the [canary deadline](./warrant-canary.md#renew-or-withdraw) and staff absences. Review the statement before any renewal.

## Before an update

Read the release notes, check free space and confirm you can recover the current installation. If you share listings, [coordinate versions](./federation-release.md) with partners. Tell members when to expect downtime.

Follow the [update steps](./getting-started.md#updating). Afterwards check sign-in, a known listing, the tracker status and the moderation queue. Swarms can take time to repopulate as clients check in.

## If something breaks

- **The website is down.** Check [runtime issues](./troubleshooting.md#runtime-issues). If a release caused the failure, review [rollback options](./rollback.md) before changing stored data.
- **Downloads stopped.** Compare a second torrent, check the tracker status and review [announce problems](./troubleshooting.md#tracker-issues).
- **A partner is suspended.** Contact the operator and [verify both sites](./federation.md#canary-suspension-and-manual-recovery) before resuming.
- **You need to recover data.** Follow [Backup & Restore](./backup-restore.md). Practice on an isolated machine periodically so you know the procedure works.
