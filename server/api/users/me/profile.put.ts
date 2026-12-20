import { z } from 'zod';
import { db, schema } from '../../../db';
import { validateBody } from '../../../utils/schemas';
import { trophiesEnabled, ownedTrophies } from '../../../utils/trophies';
import { filterPublicText } from '../../../utils/slurFilter';
import { rateLimit, RATE_LIMITS } from '../../../utils/rateLimit';

const profile = z.object({
  privateProfile: z.boolean(),
  bio: z.string().trim().max(300),
  titleId: z.string().min(1).max(64).nullable(),
  frameId: z.string().min(1).max(64).nullable(),
});

export default defineEventHandler(async event => {
  const { user } = await requireAuthSession(event);
  await rateLimit(event, RATE_LIMITS.mutation);
  const body = await validateBody(event, profile);
  const owned = new Set((await ownedTrophies(db, user.id)).map(item => item.id));
  if ([body.titleId, body.frameId].some(id => id && !owned.has(id))) {
    throw createError({ statusCode: 403 });
  }
  const changes = { ...(await trophiesEnabled() ? body : {privateProfile: body.privateProfile}), bio: await filterPublicText(body.bio) };
  const prefs = schema.memberPreferences;
  await db.insert(prefs).values({ userId: user.id, ...changes })
    .onConflictDoUpdate({ target: prefs.userId, set: changes });
  return { success: true };
});
