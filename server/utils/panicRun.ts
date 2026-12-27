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
  torrentScreenshots,
  mcpConnections,
  mcpOAuthRecords,
} from '../db/schema';
import { encryptField, encryptJson, encryptList, encrypt, PANIC_LOCK_ID } from './panic';
import { generateDataKey, sealDataKey } from './panicEnvelope';
import { purgePanicRedisData, readPanicPurgeProgress } from './panicPurge';
import { advanceArtworkCacheEpoch } from './artworkCache';
import { protectFederation } from './panicFederation';
import { protectSitePlugins } from './sitePlugins';
import { invalidateBannedIps } from './bannedIps';
import { SETTINGS_KEYS, deleteSetting, forgetSetting, getSettingFresh, setSetting } from './settings';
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
  envelope?: {
    sealedKey: string;
    sealedPrivateKey: string;
    /**
     * Token hash of the arm this run was started with. The run only goes on
     * if that arm is still the current one once it holds the lock: an admin
     * who disarmed or replaced the link meanwhile is obeyed.
     */
    tokenHash: string;
    /** Last word of the caller, asked under the lock (the watchdog's rules) */
    stillWanted?: (tx: PanicTx) => Promise<boolean>;
  };
}

/** A transaction of this app's database */
export type PanicTx = Parameters<Parameters<typeof db.transaction>[0]>[0];

/**
 * - `encrypted`: this call encrypted the database
 * - `already_encrypted`: another run got there first, nothing was changed
 * - `revoked`: the arm or the rule behind a remote run no longer stands,
 *   nothing was changed
 */
export type PanicRunOutcome = 'encrypted' | 'already_encrypted' | 'revoked';

/**
 * Run `fn` in a transaction that holds the lock of panic mode. Everything
 * that decides whether a run may start (arming, disarming, the watchdog's
 * rules, the canary) writes under it: such a write either lands before a run
 * looks, and is obeyed, or waits for the run to end.
 */
export function withPanicLock<T>(fn: (tx: PanicTx) => Promise<T>): Promise<T> {
  return db.transaction(async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(${PANIC_LOCK_ID})`);
    return fn(tx);
  });
}

/** Retry removal of privacy-sensitive Redis data after panic mode. The marker
 * contains no member data and lets a restored site surface a failed purge. */
export async function retryPanicRedisPurge(): Promise<boolean> {
  const key = SETTINGS_KEYS.PANIC_REDIS_PURGE_PENDING;
  return db.transaction(async tx => {
    await tx.execute(sql`select pg_advisory_xact_lock_shared(${PANIC_LOCK_ID})`);
    const [lock] = await tx.execute<{ acquired: boolean }>(
      sql`select pg_try_advisory_xact_lock(${PANIC_LOCK_ID}, 1) as acquired`,
    );
    if (!lock?.acquired) return false;
    const [state] = await tx.select({
      encrypted: panicState.isEncrypted,
      encryptedAt: panicState.encryptedAt,
    }).from(panicState).limit(1);
    const pending = await getSettingFresh(key, tx);
    if (pending === null) return true;
    // The persisted millisecond cutoffs remove the backlog that existed at
    // panic encryption. Later tracker events and Torznab decisions survive
    // whether this retry runs before or after restoration.
    const progress = readPanicPurgeProgress(pending);
    const encryptedAt = state?.encryptedAt?.getTime();
    const effectiveProgress = {
      ...progress,
      ...(progress.trackerAbuseBefore === undefined && state?.encrypted && encryptedAt !== undefined && { trackerAbuseBefore: encryptedAt }),
      ...(progress.torznabBlocksBefore === undefined && state?.encrypted && encryptedAt !== undefined && { torznabBlocksBefore: encryptedAt }),
      ...(progress.securityAlertsBefore === undefined && state?.encrypted && encryptedAt !== undefined && { securityAlertsBefore: encryptedAt }),
    };
    const result = await purgePanicRedisData(effectiveProgress);
    if (result.complete) await deleteSetting(key, tx);
    else await setSetting(key, JSON.stringify(result.progress), tx);
    return result.complete;
  });
}

/**
 * Panic mode: encrypt all sensitive data with `key`, in one transaction.
 * Shared by the admin panel (key derived from the typed panic password) and
 * the remote trigger (random key, sealed).
 */
export async function encryptEverything(key: Buffer, run: PanicRunState): Promise<PanicRunOutcome> {
  const { salt } = run;
  const sealedKey = run.envelope?.sealedKey ?? null;
  const sealedPrivateKey = run.envelope?.sealedPrivateKey ?? null;

  // Single transaction: a crash halfway must not leave the DB half encrypted
  // without the salt saved.
  // One run at a time: a second request (a retry after a proxy timeout)
  // would encrypt the ciphertext again and overwrite the salt of the first
  const outcome = await withPanicLock<PanicRunOutcome>(async (tx) => {
    const [state] = await tx.select().from(panicState).limit(1);
    if (state?.isEncrypted) return 'already_encrypted';

    if (run.envelope) {
      const [arm] = await tx.select({ tokenHash: panicRemote.tokenHash }).from(panicRemote).limit(1);
      if (!arm || arm.tokenHash !== run.envelope.tokenHash) return 'revoked';
      if (run.envelope.stillWanted && !(await run.envelope.stillWanted(tx))) return 'revoked';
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
          bannedIp: encryptField(user.bannedIp, key) ?? undefined,
        })
        .where(eq(users.id, user.id));
    }

    // =====================================================================
    // Encrypt torrent data (including .torrent file and metadata)
    // =====================================================================
    // Close all channels before restore. In-flight imports carry the old
    // generation and cannot commit after an administrator resumes a link.
    await protectFederation(tx, key, 'encrypt');
    await protectSitePlugins(tx, key, 'encrypt');
    // Temporary redaction is not a permanent withdrawal.
    await tx.execute(sql`set local trackarr.panic_rewrite = 'on'`);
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
        banner: torrent.banner,
      });
      const encryptedMeta = encrypt(originalMeta, key);

      const shots = await tx.select().from(torrentScreenshots).where(eq(torrentScreenshots.torrentId, torrent.id));
      for (const shot of shots) {
        const data = Buffer.from(encrypt(shot.data.toString('base64'), key), 'utf8');
        await tx.update(torrentScreenshots).set({ data }).where(eq(torrentScreenshots.name, shot.name));
      }

      // The poster shows what the torrent is: its image is encrypted in
      // place (served as an opaque file) and unlinked until restore
      for (const name of [torrent.poster, torrent.banner]) {
        if (!name) continue;
        const [image] = await tx.select().from(uploads).where(eq(uploads.name, name));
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
          banner: null,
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
    // Make in-flight artwork requests stale even if the site is restored
    // before their remote provider call returns.
    await advanceArtworkCacheEpoch(tx);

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

    // The warrant canary stops with panic mode: a statement that nothing
    // happened must not outlive the emergency. In the same transaction, so
    // that an encrypted site never keeps one. Publishing it again is a choice.
    await deleteSetting(SETTINGS_KEYS.WARRANT_CANARY, tx);
    // This marker commits with the encrypted state. A crash or Redis outage
    // immediately after commit is therefore visible and retried on restore.
    const redisCutoff = Date.now();
    await setSetting(SETTINGS_KEYS.PANIC_REDIS_PURGE_PENDING, JSON.stringify({
      cursor: '0',
      fixedKeysPurged: false,
      trackerAbuseBefore: redisCutoff,
      torznabBlocksBefore: redisCutoff,
      securityAlertsBefore: redisCutoff,
    }), tx);

    // Agent grants and outstanding OAuth exchanges cannot survive a panic run.
    await tx.delete(mcpConnections);
    await tx.delete(mcpOAuthRecords);

    // A remote trigger works once: its token is spent with this run
    if (run.envelope) await tx.delete(panicRemote);
    return 'encrypted';
  });
  if (outcome !== 'encrypted') return outcome;

  // Committed: a read that raced the transaction may have cached the canary
  forgetSetting(SETTINGS_KEYS.WARRANT_CANARY);

  // Passkeys and torrents changed: drop tracker caches
  invalidateTrackerUsers();
  invalidateTrackerTorrents();
  invalidateBannedIps();

  // After the commit: logs keyed by passkey or holding IPs are deleted, not
  // encrypted. The shared lock makes a concurrent restore either perform its
  // own cleanup first or wait for this bounded attempt to finish.
  if (!await retryPanicRedisPurge()) console.warn('[Panic] Redis cleanup is pending');

  return outcome;
}

/**
 * Panic mode without the panic password, from an armed remote trigger: the
 * secret link (api/panic/trigger) or the watchdog (plugins/panic-watchdog).
 * The data key is random and sealed with the public key made at arming: this
 * server cannot decrypt what it just encrypted.
 */
export async function runSealedPanic(
  remote: { salt: string; publicKey: string; sealedPrivateKey: string; tokenHash: string },
  stillWanted?: (tx: PanicTx) => Promise<boolean>
): Promise<PanicRunOutcome> {
  const dataKey = generateDataKey();
  try {
    return await encryptEverything(dataKey, {
      salt: remote.salt,
      envelope: {
        sealedKey: sealDataKey(dataKey, remote.publicKey),
        sealedPrivateKey: remote.sealedPrivateKey,
        tokenHash: remote.tokenHash,
        stillWanted,
      },
    });
  } finally {
    // Best effort: the key must not linger in this process
    dataKey.fill(0);
  }
}
