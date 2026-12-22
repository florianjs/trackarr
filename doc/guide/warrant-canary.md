# Warrant canary

A warrant canary is a public statement with an expiry date. For example, staff might say they have received no request for member data. They renew it only while they can still confirm every word.

![A yellow canary perched on a rope facing a lighthouse](/art/canary.webp)

## Why publish one?

Staff may be unable to discuss a confidential request for data. A regular statement gives members a date to check for the next update, even if staff later fall silent.

An independent tracker can skip this feature. [Federation](./federation.md) requires both partners to keep their statements current.

**A missing bird is a reason to check.** It does not tell you why a statement disappeared. Someone may simply have missed a reminder.

## Read the public page

Click the yellow bird in the footer or open `/canary` on your tracker. Anyone can read this page without signing in.

| What you see | What it means |
| --- | --- |
| Yellow bird and a date | The statement is still in date. Read exactly what it covers and who made it. |
| Expired statement | Staff missed the deadline. The old text is visible for context. Treat it as withdrawn. |
| No statement | Staff never published one, removed it, or started panic mode. These look the same to a visitor. |

<Screenshot themed name="public" caption="Harbor’s public statement covers requests for member data. The date at the top shows when it expires." />

If the statement is signed, [check its signature](./canary-signing.md#verify-as-a-reader) and read the dates inside the signed text. A statement about staff says nothing about requests to their hosting provider.

## Publish as an admin

1. Pick someone to check the statement and set a calendar reminder **before** expiry. For a 30-day statement, a reminder after three weeks leaves time to review it.
2. Open **Administration → Security → Warrant canary**. Select **Insert an example** or write your own. Keep only claims you can verify. Include the date and the next planned update.
3. If you [sign the text](./canary-signing.md), paste the entire signed block. Anyone with admin access can renew unsigned text.
4. Set **Valid for (days)** and select **Publish**. Look for **Valid until**, then open **View the public page** and check it while signed out.

<Screenshot themed name="editor" caption="The statement and 30-day validity are ready. Members will see the text exactly as entered." />

## Renew or withdraw

Review the facts again before the deadline. Update dates in the text and sign a fresh copy if you use signatures. Choose **Publish again (renew)**. The timer restarts immediately. Trackarr never renews automatically.

If you cannot confirm the statement, leave it to expire. **Remove** withdraws it immediately from the public page. An already open footer can take up to five minutes to refresh. [Panic mode](./panic-mode.md) also removes the statement. After a restore, review it before publishing again.

::: warning If you share a catalogue
An interruption can suspend even a link that only sends listings. Publishing a new statement alone leaves the link suspended. [Both partners must check and resume it](./federation.md#canary-suspension-and-manual-recovery).
:::

## Keep a record

The [staff audit log](./security.md#staff-audit-log) records publishing and removal. On [replicated sites](./high-availability.md), changes can take up to a minute to reach other nodes. A second copy of the signed statement on an independent channel lets readers check it during an outage.

For reminders, monitor the public [status and expiry time](./canary-signing.md#monitoring). Use alerts to prompt a human review.
