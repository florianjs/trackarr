import { eq, asc, isNotNull, sql } from 'drizzle-orm';
import { z } from 'zod';
import { db } from '../../../db';
import {
  users,
  torrents,
  panicState,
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
} from '../../../db/schema';
import { logAdminAction } from '../../../utils/adminLog';
import { SecurityAlertType, sendSecurityAlert } from '../../../utils/alerts';
import { getClientIP, protectEndpoint } from '../../../utils/rateLimit';
import {
  deriveKey,
  decryptField,
  decryptOrKeep,
  decryptJsonOrKeep,
  decryptListOrKeep,
  decrypt,
  PANIC_LOCK_ID,
} from '../../../utils/panic';
import { openSealedDataKey } from '../../../utils/panicEnvelope';
import { protectFederation } from '../../../utils/panicFederation';
import { protectSitePlugins } from '../../../utils/sitePlugins';
import { NewerPanicData, refuseNewerPanicData } from '../../../utils/panicNewer';
import { invalidateBannedIps } from '../../../utils/bannedIps';
import { invalidateTrackerTorrents, invalidateTrackerUsers } from '../../../tracker/client';
import { getSettingFresh, SETTINGS_KEYS } from '../../../utils/settings';
import { retryPanicRedisPurge } from '../../../utils/panicRun';

const bodySchema = z.object({
  panicPassword: z.string().min(1).max(256),
});

/** Torrent columns hidden in the description prefix (media ids added later) */
interface PanicTorrentMeta {
  size?: number;
  categoryId?: string | null;
  imdbId?: string | null;
  tmdbId?: number | null;
  tvdbId?: number | null;
  poster?: string | null;
  banner?: string | null;
}

/**
 * POST /api/admin/panic/restore
 * Restore encrypted database using panic password
 * This endpoint is publicly accessible (no auth required) since
 * user sessions may be invalid after encryption
 */
export default defineEventHandler(async (event) => {
  // Public endpoint: strict brute-force protection
  await protectEndpoint(event, 'auth');

  const parsed = bodySchema.safeParse(await readBody(event));
  if (!parsed.success) {
    throw createError({
      statusCode: 400,
      message: 'Panic password is required',
    });
  }
  const { panicPassword } = parsed.data;

  // Check if database is encrypted
  const currentState = await db.query.panicState.findFirst();
  if (!currentState?.isEncrypted) {
    throw createError({
      statusCode: 400,
      message: 'Database is not encrypted',
    });
  }

  if (!currentState.encryptionSalt) {
    throw createError({
      statusCode: 500,
      message: 'Encryption metadata missing. Recovery impossible.',
    });
  }

  // The account holding the panic password hash (see encrypt.post.ts)
  const admin = await db.query.users.findFirst({
    where: isNotNull(users.panicPasswordHash),
    orderBy: asc(users.createdAt),
  });

  if (!admin?.panicPasswordHash) {
    throw createError({
      statusCode: 500,
      message: 'Admin panic password hash not found',
    });
  }

  // Verify panic password matches stored hash
  const isValid = await verifyPassword(admin.panicPasswordHash, panicPassword);
  if (!isValid) {
    // No session here: the trail keeps the hashed address, the alert the address
    await logAdminAction(event, null, {
      action: 'panic.restore.failed',
      summary: 'Wrong panic password on the restore page',
    });
    void sendSecurityAlert(SecurityAlertType.PANIC_PASSWORD_FAILURE, {
      title: 'Wrong panic password',
      description: 'Someone tried to restore the encrypted database with a wrong panic password',
      ip: getClientIP(event),
      endpoint: '/api/admin/panic/restore',
    }).catch(() => {});
    throw createError({
      statusCode: 401,
      message: 'Invalid panic password',
    });
  }

  // If the post-encryption Redis purge failed, retry it under the shared panic
  // lock before any restore can commit. A Redis outage must never prevent
  // recovery. The durable marker remains when this attempt fails.
  const redisPurged = await db.transaction(async tx => {
    await tx.execute(sql`select pg_advisory_xact_lock_shared(${PANIC_LOCK_ID})`);
    const [state] = await tx.select({ encrypted: panicState.isEncrypted }).from(panicState).limit(1);
    if (!state?.encrypted || await getSettingFresh(SETTINGS_KEYS.PANIC_REDIS_PURGE_PENDING, tx) !== 'true') return true;
    return retryPanicRedisPurge(tx);
  });

  // Legacy scheme (shared IV stored in panic_state, key derived from the
  // stored hash) is still decrypted so instances encrypted before the fix
  // can be restored.
  const legacyIv = currentState.encryptionIv
    ? Buffer.from(currentState.encryptionIv, 'base64')
    : undefined;
  let key = await deriveKey(
    legacyIv ? admin.panicPasswordHash : panicPassword,
    Buffer.from(currentState.encryptionSalt, 'base64')
  );

  // Remote run: the data was encrypted with a random key, sealed for a private
  // key that the password-derived key opens (server/utils/panicEnvelope.ts)
  if (currentState.sealedKey && currentState.sealedPrivateKey) {
    try {
      key = openSealedDataKey(currentState.sealedKey, currentState.sealedPrivateKey, key);
    } catch (err) {
      console.error('[Panic] Sealed data key not opened:', err);
      throw createError({
        statusCode: 500,
        message: 'Restore failed. Database left encrypted and unchanged.',
      });
    }
  }

  // Single transaction: any decryption failure rolls everything back so the
  // data stays recoverable instead of being half restored.
  try {
    await db.transaction(async (tx) => {
      // One run at a time, and never while an encryption is still running
      await tx.execute(sql`select pg_advisory_xact_lock(${PANIC_LOCK_ID})`);
      const [state] = await tx.select().from(panicState).limit(1);
      if (!state?.isEncrypted) {
        throw new Error('Database is not encrypted any more');
      }
      // Restored and encrypted again while this request waited: the key
      // derived above belongs to the previous run and would decrypt nothing
      if (
        state.encryptionSalt !== currentState.encryptionSalt ||
        state.encryptionIv !== currentState.encryptionIv
      ) {
        throw new Error('Database was encrypted again meanwhile');
      }

      // ===================================================================
      // Decrypt user data
      // ===================================================================
      // Kept as is when not ciphertext: accounts registered and IPs recorded
      // while encrypted are in clear
      const allUsers = await tx.select().from(users);
      for (const user of allUsers) {
        await tx
          .update(users)
          .set({
            authSalt: decryptOrKeep(user.authSalt, key, legacyIv),
            authVerifier: decryptOrKeep(user.authVerifier, key, legacyIv),
            totpSecret: decryptOrKeep(user.totpSecret, key, legacyIv),
            totpRecoveryCodes: decryptListOrKeep(user.totpRecoveryCodes, key, legacyIv),
            passkey: decryptOrKeep(user.passkey, key, legacyIv)!,
            apiKey: decryptOrKeep(user.apiKey, key, legacyIv),
            lastIp: decryptOrKeep(user.lastIp, key, legacyIv) ?? undefined,
            bannedIp: decryptOrKeep(user.bannedIp, key, legacyIv) ?? undefined,
          })
          .where(eq(users.id, user.id));
      }

      // ===================================================================
      // Decrypt torrent data (including .torrent file and metadata)
      // ===================================================================
      await protectFederation(tx, key, 'restore');
      await protectSitePlugins(tx, key, 'restore');
      // Restore existing offers without making them new publications.
      await tx.execute(sql`set local trackarr.panic_rewrite = 'on'`);
      const allTorrents = await tx.select().from(torrents);
      for (const torrent of allTorrents) {
        // Parse the description to extract encrypted metadata
        const panicMetaMatch = torrent.description?.match(
          /^\[PANIC_META:([^\]]+)\](.*)?$/s
        );

        let decryptedDesc: string | null = null;
        let originalSize: number = torrent.size;
        let originalCategoryId: string | null = torrent.categoryId;
        // Absent from metadata saved by older versions, which left them in place
        let originalImdbId: string | null = torrent.imdbId;
        let originalTmdbId: number | null = torrent.tmdbId;
        let originalTvdbId: number | null = torrent.tvdbId;
        const artwork = { poster: torrent.poster, banner: torrent.banner };

        if (panicMetaMatch) {
          // Extract and decrypt metadata
          const encryptedMeta = panicMetaMatch[1]!;
          const encryptedDescPart = panicMetaMatch[2] || null;

          const meta: PanicTorrentMeta = JSON.parse(
            decrypt(encryptedMeta, key, legacyIv)
          );
          originalSize = meta.size ?? 0;
          originalCategoryId = meta.categoryId ?? null;
          if ('imdbId' in meta) originalImdbId = meta.imdbId ?? null;
          if ('tmdbId' in meta) originalTmdbId = meta.tmdbId ?? null;
          if ('tvdbId' in meta) originalTvdbId = meta.tvdbId ?? null;
          const shots = await tx.select().from(torrentScreenshots).where(eq(torrentScreenshots.torrentId, torrent.id));
          for (const shot of shots) {
            const data = Buffer.from(decrypt(shot.data.toString('utf8'), key, legacyIv), 'base64');
            await tx.update(torrentScreenshots).set({ data }).where(eq(torrentScreenshots.name, shot.name));
          }
          for (const kind of ['poster', 'banner'] as const) {
            const name = meta[kind];
            if (!name) continue;
            // Encrypted in place by panic mode: decrypt the image back
            const [image] = await tx.select().from(uploads).where(eq(uploads.name, name));
            if (image) {
              const data = Buffer.from(decrypt(image.data.toString('utf8'), key, legacyIv), 'base64');
              await tx
                .update(uploads)
                .set({ contentType: 'image/webp', data })
                .where(eq(uploads.name, image.name));
              artwork[kind] = name;
            }
          }

          // Decrypt the description part (after the metadata prefix)
          decryptedDesc = encryptedDescPart
            ? decryptField(encryptedDescPart, key, legacyIv)
            : null;
        } else {
          // Fallback: try to decrypt the whole description
          decryptedDesc = decryptOrKeep(torrent.description, key, legacyIv);
        }

        // Decrypt the .torrent file (Buffer -> utf8 string -> decrypt -> base64 -> Buffer)
        let decryptedTorrentData: Buffer | null = null;
        if (torrent.torrentData) {
          const encryptedStr = torrent.torrentData.toString('utf8');
          const decryptedBase64 = decrypt(encryptedStr, key, legacyIv);
          decryptedTorrentData = Buffer.from(decryptedBase64, 'base64');
        }

        await tx
          .update(torrents)
          .set({
            // Kept as is when not ciphertext (edited while encrypted by an
            // older version): one such row must not make the restore fail
            name: decryptOrKeep(torrent.name, key, legacyIv) ?? torrent.name,
            description: decryptedDesc,
            torrentData: decryptedTorrentData,
            size: originalSize,
            categoryId: originalCategoryId,
            imdbId: originalImdbId,
            tmdbId: originalTmdbId,
            tvdbId: originalTvdbId,
            ...artwork,
          })
          .where(eq(torrents.id, torrent.id));
      }

      // ===================================================================
      // Content below may be in clear: left so by older versions, or written
      // while encrypted (sessions stay valid). Plaintext is kept, not an error.
      // ===================================================================

      // ===================================================================
      // Decrypt forum topic titles
      // ===================================================================
      const allTopics = await tx.select().from(forumTopics);
      for (const topic of allTopics) {
        await tx
          .update(forumTopics)
          .set({
            title: decryptOrKeep(topic.title, key, legacyIv) ?? topic.title,
          })
          .where(eq(forumTopics.id, topic.id));
      }

      // ===================================================================
      // Decrypt forum posts
      // ===================================================================
      const allPosts = await tx.select().from(forumPosts);
      for (const post of allPosts) {
        await tx
          .update(forumPosts)
          .set({
            content:
              decryptOrKeep(post.content, key, legacyIv) ?? post.content,
          })
          .where(eq(forumPosts.id, post.id));
      }

      // ===================================================================
      // Decrypt torrent comments
      // ===================================================================
      const allComments = await tx.select().from(torrentComments);
      for (const comment of allComments) {
        await tx
          .update(torrentComments)
          .set({
            content:
              decryptOrKeep(comment.content, key, legacyIv) ?? comment.content,
          })
          .where(eq(torrentComments.id, comment.id));
      }

      // ===================================================================
      // Decrypt private messages and shoutbox messages
      // ===================================================================
      const allMessages = await tx.select().from(privateMessages);
      for (const message of allMessages) {
        await tx
          .update(privateMessages)
          .set({
            body: decryptOrKeep(message.body, key, legacyIv) ?? message.body,
          })
          .where(eq(privateMessages.id, message.id));
      }

      const allShouts = await tx.select().from(shoutMessages);
      for (const shout of allShouts) {
        await tx
          .update(shoutMessages)
          .set({ body: decryptOrKeep(shout.body, key, legacyIv) ?? shout.body })
          .where(eq(shoutMessages.id, shout.id));
      }

      // ===================================================================
      // Decrypt banned IPs. Rewritten rather than updated: a ban added while
      // encrypted (from a user's encrypted last IP) may decrypt to an IP
      // already banned, which would break the primary key.
      // ===================================================================
      const allBans = await tx.select().from(bannedIps);
      await tx.delete(bannedIps);
      // Chunked: one insert is capped at 65535 bound parameters
      for (let i = 0; i < allBans.length; i += 1000) {
        await tx
          .insert(bannedIps)
          .values(
            allBans.slice(i, i + 1000).map((ban) => ({
              ip: decryptOrKeep(ban.ip, key, legacyIv) ?? ban.ip,
              reason: decryptOrKeep(ban.reason, key, legacyIv),
              createdAt: ban.createdAt,
            }))
          )
          .onConflictDoNothing();
      }

      // ===================================================================
      // Decrypt reports, bounties and the bonus ledger
      // ===================================================================
      const allReports = await tx.select().from(reports);
      for (const report of allReports) {
        await tx
          .update(reports)
          .set({
            reason: decryptOrKeep(report.reason, key, legacyIv) ?? report.reason,
            details: decryptOrKeep(report.details, key, legacyIv),
            resolution: decryptOrKeep(report.resolution, key, legacyIv),
          })
          .where(eq(reports.id, report.id));
      }

      const allBounties = await tx.select().from(bounties);
      for (const bounty of allBounties) {
        await tx
          .update(bounties)
          .set({
            title: decryptOrKeep(bounty.title, key, legacyIv) ?? bounty.title,
            description: decryptOrKeep(bounty.description, key, legacyIv),
            imdbId: decryptOrKeep(bounty.imdbId, key, legacyIv),
          })
          .where(eq(bounties.id, bounty.id));
      }

      const allTransactions = await tx.select().from(bonusTransactions);
      for (const transaction of allTransactions) {
        await tx
          .update(bonusTransactions)
          .set({
            description: decryptOrKeep(transaction.description, key, legacyIv),
          })
          .where(eq(bonusTransactions.id, transaction.id));
      }

      const allAdjustments = await tx.select().from(statAdjustments);
      for (const adjustment of allAdjustments) {
        await tx
          .update(statAdjustments)
          .set({ reason: decryptOrKeep(adjustment.reason, key, legacyIv)! })
          .where(eq(statAdjustments.id, adjustment.id));
      }

      // ===================================================================
      // Decrypt sign-up payments, IP appeals, mute reasons and the audit
      // trail. In clear when encrypted by an older version, or written since.
      // ===================================================================
      const allPayments = await tx.select().from(registrationPayments);
      for (const payment of allPayments) {
        await tx
          .update(registrationPayments)
          .set({
            address: decryptOrKeep(payment.address, key, legacyIv) ?? payment.address,
            txids: decryptListOrKeep(payment.txids, key, legacyIv),
            solReference: decryptOrKeep(payment.solReference, key, legacyIv),
          })
          .where(eq(registrationPayments.id, payment.id));
      }

      const allAppeals = await tx.select().from(ipAppeals);
      for (const appeal of allAppeals) {
        await tx
          .update(ipAppeals)
          .set({
            message: decryptOrKeep(appeal.message, key, legacyIv) ?? appeal.message,
            staffNote: decryptOrKeep(appeal.staffNote, key, legacyIv),
          })
          .where(eq(ipAppeals.id, appeal.id));
      }

      const allMutes = await tx.select().from(shoutMutes);
      for (const mute of allMutes) {
        if (mute.reason === null) continue;
        await tx
          .update(shoutMutes)
          .set({ reason: decryptOrKeep(mute.reason, key, legacyIv) })
          .where(eq(shoutMutes.userId, mute.userId));
      }

      const allActions = await tx.select().from(adminActions);
      for (const action of allActions) {
        await tx
          .update(adminActions)
          .set({
            summary: decryptOrKeep(action.summary, key, legacyIv) ?? action.summary,
            metadata: decryptJsonOrKeep(action.metadata, key, legacyIv),
          })
          .where(eq(adminActions.id, action.id));
      }

      // Last check: nothing may still need the key that is cleared below
      await refuseNewerPanicData(tx);

      // ===================================================================
      // Update panic state
      // ===================================================================
      await tx
        .update(panicState)
        .set({
          isEncrypted: false,
          encryptedAt: null,
          encryptionSalt: null,
          encryptionIv: null,
          sealedKey: null,
          sealedPrivateKey: null,
        })
        .where(eq(panicState.id, 'singleton'));
    });
  } catch (err) {
    console.error('[Panic] Restore failed, transaction rolled back:', err);
    if (err instanceof NewerPanicData) {
      throw createError({
        statusCode: 409,
        message: 'This database was encrypted by a newer version of Trackarr. Nothing was changed. Update this server to that version, then restore again.',
      });
    }
    throw createError({
      statusCode: 500,
      message: 'Restore failed. Database left encrypted and unchanged.',
    });
  }

  // Passkeys and torrents changed: drop tracker caches
  invalidateTrackerUsers();
  invalidateTrackerTorrents();
  invalidateBannedIps();

  await logAdminAction(event, null, {
    action: 'panic.restore',
    summary: 'Panic mode ended: database restored with the panic password',
  });
  void sendSecurityAlert(SecurityAlertType.PANIC_MODE, {
    title: 'Panic mode ended',
    description: 'The database was restored with the panic password',
    ip: getClientIP(event),
    endpoint: '/api/admin/panic/restore',
  }, 'restore').catch(() => {});

  return {
    success: true,
    message: 'Database restored successfully',
    redisPurged,
  };
});
