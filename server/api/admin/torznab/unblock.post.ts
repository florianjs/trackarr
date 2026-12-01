/**
 * POST /api/admin/torznab/unblock
 * Unblock a user from Torznab API using their blockId (admin only)
 */

import { createHash } from 'crypto';
import { eq } from 'drizzle-orm';
import { db, schema } from '../../../db';
import { requireAdminSession } from '../../../utils/adminAuth';
import { logAdminAction } from '../../../utils/adminLog';
import { redis } from '../../../redis/client';

const TORZNAB_BLOCK_KEY = 'torznab:blocked';

export default defineEventHandler(async (event) => {
  const session = await requireAdminSession(event);

  const { blockId } = await readBody<{ blockId: string }>(event);

  if (!blockId || typeof blockId !== 'string' || blockId.length !== 16) {
    throw createError({
      statusCode: 400,
      message: 'Invalid blockId',
    });
  }

  try {
    // Get all blocked users and find the one matching the blockId
    const blockedData = await redis.hgetall(TORZNAB_BLOCK_KEY);

    let targetPasskey: string | null = null;

    for (const passkey of Object.keys(blockedData)) {
      const hash = createHash('sha256')
        .update(passkey)
        .digest('hex')
        .substring(0, 16);
      if (hash === blockId) {
        targetPasskey = passkey;
        break;
      }
    }

    if (!targetPasskey) {
      throw createError({
        statusCode: 404,
        message: 'Blocked user not found',
      });
    }

    // Unblock the user
    await redis.hdel(TORZNAB_BLOCK_KEY, targetPasskey);

    // Blocks are keyed by passkey: name the member, never the key
    const [member] = await db
      .select({ id: schema.users.id, username: schema.users.username })
      .from(schema.users)
      .where(eq(schema.users.passkey, targetPasskey))
      .limit(1)
      .then(
        (rows) => rows,
        () => [] // The unblock is done: a failed lookup only shortens the trail
      );
    await logAdminAction(event, session.user, {
      action: 'torznab.unblock',
      targetType: 'user',
      targetId: member?.id ?? null,
      summary: `Unblocked Torznab access for ${member?.username ?? 'a member whose passkey changed since'}`,
    });

    return {
      success: true,
      message: 'User unblocked successfully',
    };
  } catch (error) {
    if ((error as { statusCode?: number }).statusCode) {
      throw error;
    }

    console.error('[Torznab] Failed to unblock user:', error);
    throw createError({
      statusCode: 500,
      message: 'Failed to unblock user',
    });
  }
});
