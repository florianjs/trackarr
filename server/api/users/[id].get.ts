import { equippedStyles, profileCosmetics } from '../../utils/cosmetics';
import { trophiesEnabled, ownedTrophies } from '../../utils/trophies';
import { sharingRatio } from '../../../shared/utils/trophies';
import { db, schema } from '../../db';
import { and, eq, sql } from 'drizzle-orm';
import { z } from 'zod';
import { canViewProfileSection } from '../../utils/profilePrivacy';
import { normalizeProfilePrivacy } from '../../../shared/utils/profilePrivacy';
import { defaultCosmeticVisibility, visibleOutfit } from '../../../shared/utils/cosmeticVisibility';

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
    columns: { privateProfile: true, profilePrivacy: true, bio: true, titleId: true, frameId: true, profileScene: true },
  });
  const own = viewer.id === user.id;
  const staff = viewer.isAdmin || viewer.isModerator;
  if (prefs?.privateProfile && !own && !staff) {
    return { id: user.id, username: user.username, hidden: true };
  }
  const canSeeLastSeen = canViewProfileSection(prefs, 'lastSeen', own, staff);
  const canSeeStats = canViewProfileSection(prefs, 'stats', own, staff);
  const canSeeShowcase = canViewProfileSection(prefs, 'trophiesShowcase', own, staff);
  const canSeeBio = canViewProfileSection(prefs, 'bio', own, staff);
  const enabled = canSeeShowcase ? await trophiesEnabled() : false;
  const collected = enabled ? await ownedTrophies(db, user.id) : [];
  const uploadsCount = canSeeStats ? await db
    .select({ count: sql<number>`count(*)::int` })
    .from(schema.torrents)
    .where(and(eq(schema.torrents.uploaderId, params.id),
      own || staff ? undefined : eq(schema.torrents.isApproved, true))) : [];

  const [equipped, cosmetics] = canSeeShowcase
    ? await Promise.all([
      equippedStyles([user.id]).then(styles => styles.get(user.id) ?? {}),
      profileCosmetics(),
    ])
    : [{}, defaultCosmeticVisibility] as const;
  const outfit = visibleOutfit(equipped, cosmetics);

  return {
    id: user.id,
    username: user.username,
    isAdmin: user.isAdmin,
    isModerator: user.isModerator,
    avatarUrl: user.avatarUrl,
    privateProfile: prefs?.privateProfile ?? false,
    ...(canSeeLastSeen ? { lastSeen: user.lastSeen } : {}),
    ...(canSeeStats ? {
      uploaded: user.uploaded,
      downloaded: user.downloaded,
      createdAt: user.createdAt,
      ratio: sharingRatio(user.uploaded, user.downloaded),
      uploadsCount: uploadsCount[0]?.count || 0,
    } : {}),
    ...(canSeeBio ? { bio: prefs?.bio ?? '' } : {}),
    ...(canSeeShowcase ? {
      ...(own ? { profilePrivacy: normalizeProfilePrivacy(prefs?.profilePrivacy) } : {}),
      inventory: own ? await db.select({type:schema.memberCosmetics.type, variant:schema.memberCosmetics.variant})
        .from(schema.memberCosmetics).where(eq(schema.memberCosmetics.userId,user.id)) : undefined,
      outfit,
      profileScene: cosmetics.profile_scenes ? (prefs?.profileScene ?? 'auto') : 'none',
      profileCosmetics: cosmetics,
      trophiesEnabled: enabled,
      collected,
      title: collected.find(item => item.id === prefs?.titleId) ?? null,
      frame: collected.find(item => item.id === prefs?.frameId) ?? null,
    } : {}),
  };
});
