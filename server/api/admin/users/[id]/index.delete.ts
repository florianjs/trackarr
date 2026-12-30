import { eq, or } from 'drizzle-orm';
import { db, schema } from '~~/server/db';
import { generatePasskey } from '~~/server/utils/auth';
import { bumpedSessionVersion } from '~~/server/utils/adminAuth';
import { logAdminAction } from '~~/server/utils/adminLog';
import { removeAvatarFile } from '~~/server/utils/uploads';
import { requireModerationTarget } from '~~/server/utils/userModeration';
import { clearTorznabUserStats, unblockTorznabUser } from '~~/server/utils/torznabStats';
import { invalidateTrackerUsers } from '~~/server/tracker/client';
import { deletedUsername, randomDeletedUsername } from '~~/shared/utils/userModeration';
import { isUniqueViolation } from '~~/server/utils/dbErrors';

/**
 * DELETE /api/admin/users/:id
 * Delete an account (admin only). The row is anonymised rather than removed:
 * torrents, forum posts and comments keep an author, but the account can no
 * longer sign in or announce, and the username is freed.
 */
export default defineEventHandler(async (event) => {
  const { session, target } = await requireModerationTarget(event, 'delete');

  // Deleting clears the credentials, and this hash is the only copy: without
  // it panic mode can neither be triggered nor restored
  if (target.panicPasswordHash) {
    throw createError({
      statusCode: 400,
      message: 'This account holds the panic password and cannot be deleted',
    });
  }

  // Derived name first; if someone holds it already, random ones
  const anonymise = (username: string) =>
    db.transaction(async (tx) => {
      await tx
        .update(schema.users)
        .set({
          username,
          authSalt: null,
          authVerifier: null,
          panicPasswordHash: null,
          passkey: generatePasskey(),
          apiKey: null,
          // Two-factor secret and recovery codes leave with the other credentials
          totpSecret: null,
          totpEnabled: false,
          totpLastStep: 0,
          totpRecoveryCodes: [],
          isAdmin: false,
          isModerator: false,
          isBanned: true,
          roleId: null,
          roleManual: true,
          lastIp: null,
          bannedIp: null,
          avatarUrl: null,
          invitesRemaining: 0,
          freeleechTokens: 0,
          sessionVersion: bumpedSessionVersion(),
        })
        .where(eq(schema.users.id, target.id));
      // The user row survives anonymisation, so cascading deletes do not run.
      // Keep the profile private without retaining its bio or saved searches.
      const prefs = schema.memberPreferences;
      await tx.delete(prefs).where(eq(prefs.userId, target.id));
      await tx.insert(prefs).values({ userId: target.id, privateProfile: true });
      await tx.delete(schema.memberTrophies).where(eq(schema.memberTrophies.userId, target.id));
      await tx.delete(schema.memberCosmetics).where(eq(schema.memberCosmetics.userId, target.id));
      await tx.delete(schema.watchlist)
        .where(or(eq(schema.watchlist.userId, target.id), eq(schema.watchlist.uploaderId, target.id)));
      await tx.delete(schema.shoutMutes).where(eq(schema.shoutMutes.userId, target.id));
      // The tracker skips banned accounts when it writes this activity, so a
      // flush still pending cannot bring it back (tracker/src/ledger.rs).
      await tx.delete(schema.memberDailyActivity).where(eq(schema.memberDailyActivity.userId, target.id));
      await tx.delete(schema.reseedAnswers).where(eq(schema.reseedAnswers.userId, target.id));
      await tx.delete(schema.freeleechTokenUses).where(eq(schema.freeleechTokenUses.userId, target.id));
      await tx.delete(schema.freeleechTokenTransactions).where(eq(schema.freeleechTokenTransactions.userId, target.id));
      await tx.delete(schema.questClaims).where(eq(schema.questClaims.userId, target.id));
      await tx.delete(schema.streakMilestoneGrants).where(eq(schema.streakMilestoneGrants.userId, target.id));
      await tx
        .delete(schema.ipHoldPeers)
        .where(
          or(
            eq(schema.ipHoldPeers.heldUserId, target.id),
            eq(schema.ipHoldPeers.peerUserId, target.id)
          )
        );
    });

  let username = deletedUsername(target.id);
  for (let attempt = 0; ; attempt++) {
    try {
      await anonymise(username);
      break;
    } catch (err) {
      if (!isUniqueViolation(err) || attempt >= 4) throw err;
      username = randomDeletedUsername();
    }
  }

  await removeAvatarFile(target.avatarUrl);
  await unblockTorznabUser(target.passkey);
  await clearTorznabUserStats(target.passkey);
  invalidateTrackerUsers();

  // The old username is not kept: deleting an account frees and forgets it
  await logAdminAction(event, session.user, {
    action: 'user.delete',
    targetType: 'user',
    targetId: target.id,
    summary: `Deleted an account, now ${username}`,
    metadata: { wasModerator: target.isModerator },
  });

  return { success: true, username };
});
