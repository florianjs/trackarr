import { z } from 'zod';
import { sceneChoices } from '../../../../shared/utils/profileScenes';
import { db, schema } from '../../../db';
import { rateLimit, RATE_LIMITS } from '../../../utils/rateLimit';
import { validateBody } from '../../../utils/schemas';

const scene = z.object({ profileScene: z.enum(sceneChoices) });
export default defineEventHandler(async event => {
  const { user } = await requireAuthSession(event);
  await rateLimit(event, RATE_LIMITS.mutation);
  const { profileScene } = await validateBody(event, scene);
  const prefs = schema.memberPreferences;
  await db.insert(prefs).values({ userId:user.id, profileScene })
    .onConflictDoUpdate({ target:prefs.userId, set:{ profileScene } });
  return { profileScene };
});
