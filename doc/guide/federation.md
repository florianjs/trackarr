# Federation

Two independent trackers can offer each other selected torrent listings. Each community decides what to publish and keeps its own accounts, rules and tracker.

![Two independent lighthouses linked across the sea](/art/federation.webp)

Imagine **Harbor** has a collection of public domain recordings. **Island** wants to list some of them. With this optional pilot, Harbor can offer its Audio category. Island's moderators review each new proposal before members see it.

## What crosses the link?

| Shared with the partner | Stays on each site |
| --- | --- |
| Private v1 torrent metadata, including file names, paths, sizes, hashes and permitted source tags | Files themselves, accounts, passkeys, ratios, peers, comments, artwork and editorial descriptions |

Island issues its own download links. A listing can have zero local seeders even when people are seeding at Harbor. Someone with the files can [start seeding on Island](./cross-seed.md). A third partner of Harbor gets no access to Island through this link.

## Before you connect

- Choose an operator you trust. Agree on a small test category and review the file names. Share only material you are authorized to distribute.
- Check [version compatibility](./federation-release.md). Both sites need HTTPS on port 443, valid certificates, synchronized clocks and known public IPv4 addresses. Forward POST requests to `/api/federation/catalog` with the original content length. Keep internal service ports private.
- Both operators need a current [warrant canary](./warrant-canary.md) before transfers can start. Federation is disabled in demo mode.

## Pair two sites

1. On both trackers, open **Administration → Federation → Add a partner**. Enter your own domain first, then the partner's domain and their public IPv4 address. Use hostnames without `https://` or paths.
2. Select **Create code** on both sites. Send each other the codes before either person confirms.
3. **Compare fingerprints over a separate trusted channel**, such as a call. Check both domains and all five groups of characters. Anyone with a code can calculate its fingerprint.
4. Paste the partner's code and fingerprint, then select **Verify and pair** on both sites within 15 minutes. If only one side finishes in time, remove the incomplete link and start again on both sites.

<Screenshot themed name="setup" caption="Harbor enters Island’s details. On Island, reverse the domains and use Harbor’s address." />

Both panels should show **Awaiting approval**. Pairing alone sends no listings. Each code works once. You can have up to eight partners, including invitations and manual configurations.

## Authorize and check the first transfer

Try sending one listing from Harbor to Island.

1. **On Harbor**, select Audio. Each subcategory needs its own check mark. Leave **Receive nothing** selected.
2. Select **Check locally** in the [sharing preview](./federation-operations.md#preview-a-sharing-rule). Check the results before enabling the link. Once active, the partner may see candidate hashes even if the transfer fails.
3. **On Island**, choose a category for incoming proposals. Both admins select **Enable sharing**. Each approval applies only to that site and partner.
4. On Harbor, approve a small private v1 test upload. Wait at least one scan interval (30 seconds). On Island, refresh Federation and open **Awaiting review**. Review the proposal and approve it if it meets local rules.
5. Check the listing on Island. The info hash should match Harbor's. The download should use Island's own announce address and the Island member's passkey.

<Screenshot themed name="share" caption="Harbor offers Audio only. The preview shows one candidate and incoming proposals are off." />

## Canary suspension and manual recovery

An expired or removed statement, panic mode or a prolonged outage can suspend sharing. Existing approved copies stay local. Contact the other operator independently, check both public statements and resolve the cause. If both sides agree to restart, each admin must confirm the categories and select **Verify and resume** on the affected link. [Read the recovery checks](./federation-operations.md#canary-suspension-and-manual-recovery).

## Pause or leave

**Pause** stops transfers and keeps copies. For a permanent exit, coordinate withdrawals before removing a partner. Already shared copies may remain on the other site. [Review the exit procedure](./federation-operations.md#pause-or-leave).

## Next steps

- [Check transfer limits](./federation-operations.md#transfer-limits) before sharing a large collection.
- [Check copy protection](./federation-operations.md#copy-protection) to see which listings have verified copies.
- [Plan catalogue succession](./federation-operations.md#manual-catalogue-succession) before a site closes.
- [Plan an upgrade or rollback](./federation-release.md)
- [Rehearse a handover in a test environment](./federation-lab.md)

Pairing never switches users to another tracker automatically. For a replica of the same installation, use [announce continuity](./high-availability.md#announce-continuity). Keep independent partners out of `TRACKER_BACKUP_HTTP_URLS`.
