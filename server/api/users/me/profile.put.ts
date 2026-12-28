import { z } from 'zod';
import { db, schema } from '../../../db';
import { validateBody } from '../../../utils/schemas';
import { trophiesEnabled, ownedTrophies } from '../../../utils/trophies';
import { filterPublicText } from '../../../utils/slurFilter';
import { rateLimit, RATE_LIMITS } from '../../../utils/rateLimit';

const visibility = z.enum(['members', 'staff']);
const profile = z.object({
  privateProfile: z.boolean(),
  profilePrivacy: z.object({
    lastSeen: visibility,
    stats: visibility,
    uploads: visibility,
    trophiesShowcase: visibility,
    bio: visibility,
    forumStats: visibility,
  }).optional(),
  bio: z.string().trim().max(300),
  titleId: z.string().min(1).max(64).nullable().optional(),
  frameId: z.string().min(1).max(64).nullable().optional(),
});

export default defineEventHandler(async event => {
  const { user } = await requireAuthSession(event);
  await rateLimit(event, RATE_LIMITS.mutation);
  const body = await validateBody(event, profile);
  const selections = [body.titleId, body.frameId].filter((id): id is string => typeof id === 'string');
  if (selections.length) {
    const owned = new Set((await ownedTrophies(db, user.id)).map(item => item.id));
    if (selections.some(id => !owned.has(id))) throw createError({ statusCode: 403 });
  }
  const cosmeticsEnabled = await trophiesEnabled();
  const changes = {
    privateProfile: body.privateProfile,
    ...(body.profilePrivacy ? { profilePrivacy: body.profilePrivacy } : {}),
    ...(cosmeticsEnabled && body.titleId !== undefined ? { titleId: body.titleId } : {}),
    ...(cosmeticsEnabled && body.frameId !== undefined ? { frameId: body.frameId } : {}),
    bio: await filterPublicText(body.bio),
  };
  const prefs = schema.memberPreferences;
  await db.insert(prefs).values({ userId: user.id, ...changes })
    .onConflictDoUpdate({ target: prefs.userId, set: changes });
  return { success: true };
});
