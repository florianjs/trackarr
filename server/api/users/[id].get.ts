import { equippedStyles } from '../../utils/cosmetics';
import { trophiesEnabled, ownedTrophies } from '../../utils/trophies';
import { sharingRatio } from '../../../shared/utils/trophies';
import { db, schema } from '../../db';
import { and, eq, sql } from 'drizzle-orm';
import { z } from 'zod';

const paramsSchema = z.object({
  id: z.string().min(1),
});

export default defineEventHandler(async (event) => {
  setHeader(event, 'Cache-Control', 'private, no-store');
  const { user: viewer } = await requireAuthSession(event);

  const params = paramsSchema.parse(getRouterParams(event));

  const user = await db.query.users.findFirst({
    where: eq(schema.users.id, params.id),
    columns: {
      id: true,
      username: true,
      isAdmin: true,
      isModerator: true,
      uploaded: true,
      downloaded: true,
      createdAt: true,
      lastSeen: true,
      avatarUrl: true,
    },
  });

  if (!user) {
    throw createError({
      statusCode: 404,
      message: 'User not found',
    });
  }

  const prefs = await db.query.memberPreferences.findFirst({
    where: eq(schema.memberPreferences.userId, params.id),
    columns: { privateProfile: true, bio: true, titleId: true, frameId: true, profileScene: true },
  });
  const own = viewer.id === user.id;
  const staff = viewer.isAdmin || viewer.isModerator;
  if (prefs?.privateProfile && !own && !staff) {
    return { id: user.id, username: user.username, hidden: true };
  }
  const enabled = await trophiesEnabled();
  const collected = enabled ? await ownedTrophies(db, user.id) : [];

  // Count uploads
  const uploadsCount = await db
    .select({ count: sql<number>`count(*)::int` })
    .from(schema.torrents)
    .where(and(eq(schema.torrents.uploaderId, params.id),
      own || staff ? undefined : eq(schema.torrents.isApproved, true)));

  return {
    ...user,
    ratio: sharingRatio(user.uploaded, user.downloaded),
    bio: prefs?.bio ?? '',
    privateProfile: prefs?.privateProfile ?? false,
    inventory: own ? await db.select({type:schema.memberCosmetics.type, variant:schema.memberCosmetics.variant})
      .from(schema.memberCosmetics).where(eq(schema.memberCosmetics.userId,user.id)) : undefined,
    outfit: (await equippedStyles([user.id])).get(user.id) ?? {},
    profileScene: prefs?.profileScene ?? 'auto',
    trophiesEnabled: enabled, collected,
    title: collected.find(item => item.id === prefs?.titleId) ?? null,
    frame: collected.find(item => item.id === prefs?.frameId) ?? null,
    uploadsCount: uploadsCount[0]?.count || 0,
  };
});
