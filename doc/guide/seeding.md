# Seeding and ratio

When you leave a completed torrent running, others can download pieces from you. Your client calls this **seeding**. It helps keep a release available after the original uploader leaves.

## Read your ratio

Your ratio is credited upload divided by counted download. For example, if you have uploaded 6 GiB and downloaded 4 GiB, your ratio is **1.50**.

| Next action | Upload | Counted download | Ratio |
| --- | --- | --- | --- |
| Download another 2 GiB | 6 GiB | 6 GiB | 1.00 |
| Then upload 3 GiB | 9 GiB | 6 GiB | 1.50 |
| Then download 2 GiB during freeleech | 9 GiB | 6 GiB | 1.50 |

**Freeleech** means the download does not add to your counted total. Check the listing and your community's seeding rules. If your tracker sets a minimum ratio, falling below it can block ordinary downloads.

You may also hold **freeleech tokens**. Use one from a torrent's page **before** you start: for a limited time, what you download there does not count, and the minimum ratio does not block it. Data already counted stays counted. Hit and run rules still apply. Your profile shows your balance, the tokens in use and your history.

## Why hasn't my upload changed?

Time and bytes are different. You can seed all night without anyone downloading. For upload credit, another local account must have been downloading that torrent at some point since your last update. It also needs updates from your client, called **announces**. The first update sets a starting point.

Check that your client says **Seeding**, that the tracker has accepted the announce and that someone needs pieces. Give the next update time to arrive. Running extra clients on the same account does not multiply seed time.

## Avoid a hit and run

Some communities require a minimum amount of time sharing each completed download. Stopping too early can create a **Hit & Run** entry even when your overall ratio is high.

- Keep your client open and the files in their original location.
- If you moved them, point the client at the new location and recheck the data before resuming.
- If a warning looks wrong, send staff the title, approximate times and error message. Remove your passkey from any screenshot.

See [how the tracker counts transfers](./anti-cheat.md#credit-rules-anomaly-detection) for the detailed rules.
