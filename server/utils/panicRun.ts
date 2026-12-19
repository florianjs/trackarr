import { eq, sql } from 'drizzle-orm';
import { db } from '../db';
import {
  users,
  torrents,
  panicState,
  panicRemote,
  forumPosts,
  forumTopics,
  torrentComments,
  bannedIps,
  privateMessages,
  shoutMessages,
  reports,
  bonusTransactions,
  statAdjustments,
  bounties,
  registrationPayments,
  ipAppeals,
  shoutMutes,
  adminActions,
  uploads,
} from '../db/schema';
import { encryptField, encryptJson, encryptList, encrypt, PANIC_LOCK_ID } from './panic';
import { generateDataKey, sealDataKey } from './panicEnvelope';
import { purgePanicRedisData } from './panicPurge';
import { invalidateBannedIps } from './bannedIps';
import { SETTINGS_KEYS, deleteSetting } from './settings';
import { invalidateTrackerTorrents, invalidateTrackerUsers } from '../tracker/client';

/** How the data key of a run can be found again on restore */
export interface PanicRunState {
  /** scrypt salt (base64): of the data key itself, or of the envelope's key */
  salt: string;
  /**
   * Remote run (server/utils/panicEnvelope.ts): the data key is random, sealed
   * with the public key, and opened on restore by the private key that the
   * panic password decrypts. Absent: the data key is derived from the panic
   * password and the salt.
   */
  envelope?: { sealedKey: string; sealedPrivateKey: string };
}

/**
 * Panic mode: encrypt all sensitive data with `key`, in one transaction.
 * Shared by the admin panel (key derived from the typed panic password) and
 * the remote trigger (random key, sealed). Throws 400 when already encrypted.
 */
export async function encryptEverything(key: Buffer, run: PanicRunState): Promise<void> {
  const { salt } = run;
  const sealedKey = run.envelope?.sealedKey ?? null;
  const sealedPrivateKey = run.envelope?.sealedPrivateKey ?? null;

  // Single transaction: a crash halfway must not leave the DB half encrypted
  // without the salt saved.
  await db.transaction(async (tx) => {
    // One run at a time: a second request (a retry after a proxy timeout)
    // would encrypt the ciphertext again and overwrite the salt of the first
    await tx.execute(sql`select pg_advisory_xact_lock(${PANIC_LOCK_ID})`);
    const [state] = await tx.select().from(panicState).limit(1);
    if (state?.isEncrypted) {
      throw createError({
        statusCode: 400,
        message: 'Database is already encrypted',
      });
    }

    // =====================================================================
    // Encrypt sensitive user data
    // =====================================================================
    const allUsers = await tx.select().from(users);
    for (const user of allUsers) {
      await tx
        .update(users)
        .set({
          authSalt: encryptField(user.authSalt, key),
          authVerifier: encryptField(user.authVerifier, key),
          totpSecret: encryptField(user.totpSecret, key),
          totpRecoveryCodes: encryptList(user.totpRecoveryCodes, key),
          passkey: encryptField(user.passkey, key)!,
          apiKey: encryptField(user.apiKey, key),
          lastIp: encryptField(user.lastIp, key) ?? undefined,
        })
        .where(eq(users.id, user.id));
    }

    // =====================================================================
    // Encrypt torrent data (including .torrent file and metadata)
    // =====================================================================
    const allTorrents = await tx.select().from(torrents);
    for (const torrent of allTorrents) {
      // Store original metadata for restoration (size, categoryId, and the
      // media ids, which would name the content as well as the title)
      const originalMeta = JSON.stringify({
        size: torrent.size,
        categoryId: torrent.categoryId,
        imdbId: torrent.imdbId,
        tmdbId: torrent.tmdbId,
        tvdbId: torrent.tvdbId,
        poster: torrent.poster,
      });
      const encryptedMeta = encrypt(originalMeta, key);

      // The poster shows what the torrent is: its image is encrypted in
      // place (served as an opaque file) and unlinked until restore
      if (torrent.poster) {
        const [image] = await tx.select().from(uploads).where(eq(uploads.name, torrent.poster));
        if (image) {
          await tx
            .update(uploads)
            .set({
              contentType: 'application/octet-stream',
              data: Buffer.from(encrypt(image.data.toString('base64'), key), 'utf8'),
            })
            .where(eq(uploads.name, image.name));
        }
      }

      // Encrypt the .torrent file (Buffer -> base64 -> encrypt -> Buffer)
      let encryptedTorrentData: Buffer | null = null;
      if (torrent.torrentData) {
        const base64Data = torrent.torrentData.toString('base64');
        const encryptedBase64 = encrypt(base64Data, key);
        encryptedTorrentData = Buffer.from(encryptedBase64, 'utf8');
      }

      // Build encrypted description with metadata prefix
      const encryptedDesc = encryptField(torrent.description, key);
      const descWithMeta = `[PANIC_META:${encryptedMeta}]${encryptedDesc ?? ''}`;

      await tx
        .update(torrents)
        .set({
          name: encryptField(torrent.name, key) ?? '[ENCRYPTED]',
          description: descWithMeta,
          torrentData: encryptedTorrentData,
          size: 0, // Hide real size
          categoryId: null, // Clear category reference
          imdbId: null,
          tmdbId: null,
          tvdbId: null,
          poster: null,
        })
        .where(eq(torrents.id, torrent.id));
    }

    // =====================================================================
    // Encrypt forum topic titles
    // =====================================================================
    const allTopics = await tx.select().from(forumTopics);
    for (const topic of allTopics) {
      await tx
        .update(forumTopics)
        .set({ title: encryptField(topic.title, key) ?? '[ENCRYPTED]' })
        .where(eq(forumTopics.id, topic.id));
    }

    // =====================================================================
    // Encrypt forum posts
    // =====================================================================
    const allPosts = await tx.select().from(forumPosts);
    for (const post of allPosts) {
      await tx
        .update(forumPosts)
        .set({
          content: encryptField(post.content, key) ?? '[ENCRYPTED]',
        })
        .where(eq(forumPosts.id, post.id));
    }

    // =====================================================================
    // Encrypt torrent comments
    // =====================================================================
    const allComments = await tx.select().from(torrentComments);
    for (const comment of allComments) {
      await tx
        .update(torrentComments)
        .set({
          content: encryptField(comment.content, key) ?? '[ENCRYPTED]',
        })
        .where(eq(torrentComments.id, comment.id));
    }

    // =====================================================================
    // Encrypt private messages and shoutbox messages
    // =====================================================================
    const allMessages = await tx.select().from(privateMessages);
    for (const message of allMessages) {
      await tx
        .update(privateMessages)
        .set({ body: encryptField(message.body, key) ?? '[ENCRYPTED]' })
        .where(eq(privateMessages.id, message.id));
    }

    const allShouts = await tx.select().from(shoutMessages);
    for (const shout of allShouts) {
      await tx
        .update(shoutMessages)
        .set({ body: encryptField(shout.body, key) ?? '[ENCRYPTED]' })
        .where(eq(shoutMessages.id, shout.id));
    }

    // =====================================================================
    // Encrypt banned IPs. The ban check compares IPs in clear, so bans are
    // inactive until restore: accepted, nobody can log in or announce
    // meanwhile (verifiers and passkeys are encrypted).
    // =====================================================================
    const allBans = await tx.select().from(bannedIps);
    for (const ban of allBans) {
      await tx
        .update(bannedIps)
        .set({
          ip: encryptField(ban.ip, key)!,
          reason: encryptField(ban.reason, key),
        })
        .where(eq(bannedIps.ip, ban.ip));
    }

    // =====================================================================
    // Encrypt reports, bounties and the bonus ledger (descriptions hold
    // torrent names and bounty titles)
    // =====================================================================
    const allReports = await tx.select().from(reports);
    for (const report of allReports) {
      await tx
        .update(reports)
        .set({
          reason: encryptField(report.reason, key) ?? '[ENCRYPTED]',
          details: encryptField(report.details, key),
          resolution: encryptField(report.resolution, key),
        })
        .where(eq(reports.id, report.id));
    }

    const allBounties = await tx.select().from(bounties);
    for (const bounty of allBounties) {
      await tx
        .update(bounties)
        .set({
          title: encryptField(bounty.title, key) ?? '[ENCRYPTED]',
          description: encryptField(bounty.description, key),
          imdbId: encryptField(bounty.imdbId, key),
        })
        .where(eq(bounties.id, bounty.id));
    }

    const allTransactions = await tx.select().from(bonusTransactions);
    for (const transaction of allTransactions) {
      await tx
        .update(bonusTransactions)
        .set({ description: encryptField(transaction.description, key) })
        .where(eq(bonusTransactions.id, transaction.id));
    }

    const allAdjustments = await tx.select().from(statAdjustments);
    for (const adjustment of allAdjustments) {
      await tx
        .update(statAdjustments)
        .set({ reason: encryptField(adjustment.reason, key)! })
        .where(eq(statAdjustments.id, adjustment.id));
    }

    // =====================================================================
    // Encrypt sign-up payments: addresses, transaction ids and Solana
    // references tie a member to an on-chain payment. Amounts, indexes and
    // statuses stay (the watcher is paused, see plugins/payment-watcher.ts).
    // =====================================================================
    const allPayments = await tx.select().from(registrationPayments);
    for (const payment of allPayments) {
      await tx
        .update(registrationPayments)
        .set({
          address: encryptField(payment.address, key)!,
          txids: encryptList(payment.txids, key),
          solReference: encryptField(payment.solReference, key),
        })
        .where(eq(registrationPayments.id, payment.id));
    }

    // =====================================================================
    // Encrypt IP appeals (members explain who shares their connection) and
    // shoutbox mute reasons
    // =====================================================================
    const allAppeals = await tx.select().from(ipAppeals);
    for (const appeal of allAppeals) {
      await tx
        .update(ipAppeals)
        .set({
          message: encryptField(appeal.message, key)!,
          staffNote: encryptField(appeal.staffNote, key),
        })
        .where(eq(ipAppeals.id, appeal.id));
    }

    const allMutes = await tx.select().from(shoutMutes);
    for (const mute of allMutes) {
      if (mute.reason === null) continue;
      await tx
        .update(shoutMutes)
        .set({ reason: encryptField(mute.reason, key) })
        .where(eq(shoutMutes.userId, mute.userId));
    }

    // =====================================================================
    // Encrypt the audit trail: summaries name members, torrents and settings
    // =====================================================================
    const allActions = await tx.select().from(adminActions);
    for (const action of allActions) {
      await tx
        .update(adminActions)
        .set({
          summary: encryptField(action.summary, key)!,
          metadata: encryptJson(action.metadata, key),
        })
        .where(eq(adminActions.id, action.id));
    }

    // =====================================================================
    // Save panic state
    // encryptionIv stays null: each value carries its own IV (iv:ct:tag).
    // A non-null IV marks data encrypted by the legacy shared-IV scheme.
    // =====================================================================
    await tx
      .insert(panicState)
      .values({
        id: 'singleton',
        isEncrypted: true,
        encryptedAt: new Date(),
        encryptionSalt: salt,
        encryptionIv: null,
        sealedKey,
        sealedPrivateKey,
      })
      .onConflictDoUpdate({
        target: panicState.id,
        set: {
          isEncrypted: true,
          encryptedAt: new Date(),
          encryptionSalt: salt,
          encryptionIv: null,
          sealedKey,
          sealedPrivateKey,
        },
      });

    // A remote trigger works once: its token is spent with this run
    if (run.envelope) await tx.delete(panicRemote);
  });

  // Passkeys and torrents changed: drop tracker caches
  invalidateTrackerUsers();
  invalidateTrackerTorrents();
  invalidateBannedIps();

  // After the commit: logs keyed by passkey or holding IPs are deleted, not
  // encrypted. A Redis failure must not hide that the database is encrypted.
  try {
    await purgePanicRedisData();
  } catch (err) {
    console.error('[Panic] Redis logs not purged:', err);
  }

  // The warrant canary stops with panic mode: a statement that nothing
  // happened must not outlive the emergency. Publishing it again is a choice.
  try {
    await deleteSetting(SETTINGS_KEYS.WARRANT_CANARY);
  } catch (err) {
    console.error('[Panic] Warrant canary not removed:', err);
  }
}

/**
 * Panic mode without the panic password, from an armed remote trigger: the
 * secret link (api/panic/trigger) or the watchdog (plugins/panic-watchdog).
 * The data key is random and sealed with the public key made at arming: this
 * server cannot decrypt what it just encrypted.
 */
export async function runSealedPanic(remote: {
  salt: string;
  publicKey: string;
  sealedPrivateKey: string;
}): Promise<void> {
  const dataKey = generateDataKey();
  try {
    await encryptEverything(dataKey, {
      salt: remote.salt,
      envelope: {
        sealedKey: sealDataKey(dataKey, remote.publicKey),
        sealedPrivateKey: remote.sealedPrivateKey,
      },
    });
  } finally {
    // Best effort: the key must not linger in this process
    dataKey.fill(0);
  }
}
