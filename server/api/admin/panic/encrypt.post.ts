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
} from '../../../db/schema';
import { requireAdminSession } from '../../../utils/adminAuth';
import { logAdminAction } from '../../../utils/adminLog';
import { SecurityAlertType, sendSecurityAlert } from '../../../utils/alerts';
import { getClientIP, protectEndpoint } from '../../../utils/rateLimit';
import {
  deriveKey,
  generateSalt,
  encryptField,
  encryptJson,
  encryptList,
  encrypt,
} from '../../../utils/panic';
import { PANIC_LOCK_ID } from '../../../utils/panic';
import { purgePanicRedisData } from '../../../utils/panicPurge';
import { invalidateBannedIps } from '../../../utils/bannedIps';
import { invalidateTrackerTorrents, invalidateTrackerUsers } from '../../../tracker/client';

const bodySchema = z.object({
  confirm: z.literal('ENCRYPT_ALL_DATA'),
  panicPassword: z.string().min(1).max(256),
});

/**
 * POST /api/admin/panic/encrypt
 * Encrypt all sensitive database data
 * This is an emergency action that renders data unreadable
 */
export default defineEventHandler(async (event) => {
  const session = await requireAdminSession(event);
  await protectEndpoint(event, 'auth');

  const parsed = bodySchema.safeParse(await readBody(event));
  if (!parsed.success) {
    throw createError({
      statusCode: 400,
      message:
        'Confirmation required. Send { confirm: "ENCRYPT_ALL_DATA", panicPassword }',
    });
  }
  const { panicPassword } = parsed.data;

  // Check if already encrypted
  const currentState = await db.query.panicState.findFirst();
  if (currentState?.isEncrypted) {
    throw createError({
      statusCode: 400,
      message: 'Database is already encrypted',
    });
  }

  // The account holding the panic password hash (set once, at setup). Looked
  // up by the hash, not by "oldest admin": demoting that account must not
  // disable panic mode
  const admin = await db.query.users.findFirst({
    where: isNotNull(users.panicPasswordHash),
    orderBy: asc(users.createdAt),
  });

  if (!admin?.panicPasswordHash) {
    throw createError({
      statusCode: 400,
      message: 'No panic password configured. Cannot encrypt.',
    });
  }

  // The key must come from the password itself: the stored hash is readable
  // by anyone holding the database, so deriving from it would protect nothing.
  const isValid = await verifyPassword(admin.panicPasswordHash, panicPassword);
  if (!isValid) {
    await logAdminAction(event, session.user, {
      action: 'panic.encrypt.failed',
      summary: `${session.user.username} entered a wrong panic password (encrypt)`,
    });
    void sendSecurityAlert(SecurityAlertType.PANIC_PASSWORD_FAILURE, {
      title: 'Wrong panic password',
      description: `${session.user.username} tried to start panic mode with a wrong panic password`,
      ip: getClientIP(event),
      endpoint: '/api/admin/panic/encrypt',
    }).catch(() => {});
    throw createError({
      statusCode: 401,
      message: 'Invalid panic password',
    });
  }

  const salt = generateSalt();
  const key = await deriveKey(panicPassword, Buffer.from(salt, 'base64'));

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
      })
      .onConflictDoUpdate({
        target: panicState.id,
        set: {
          isEncrypted: true,
          encryptedAt: new Date(),
          encryptionSalt: salt,
          encryptionIv: null,
        },
      });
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

  // Written after the encryption, so in clear: it names nobody but the actor
  await logAdminAction(event, session.user, {
    action: 'panic.encrypt',
    summary: 'Panic mode started: database encrypted',
  });
  // After the purge (the inbox was just emptied), and without the address
  void sendSecurityAlert(SecurityAlertType.PANIC_MODE, {
    title: 'Panic mode started',
    description: 'The database was encrypted with the panic password. Restore it from the panic page.',
    endpoint: '/api/admin/panic/encrypt',
  }, 'encrypt').catch(() => {});

  return {
    success: true,
    message: 'Database encrypted. Use panic password to restore.',
    encryptedAt: new Date().toISOString(),
  };
});
