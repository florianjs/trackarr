import { db, schema } from '../db';
import { eq } from 'drizzle-orm';
import { requireTrophies, ownedTrophies, trophyCatalogue, trophyProgress } from '../utils/trophies';
import { getBonusSettings } from '../utils/settings';
import { memberCatalogue } from '../../shared/utils/trophies';

export default defineEventHandler(async event => {
  const { user } = await requireAuthSession(event);
  await requireTrophies();
  const [items, owned, progress, settings, [account]] = await Promise.all([
    trophyCatalogue(), ownedTrophies(db, user.id), trophyProgress(db, user.id), getBonusSettings(),
    db.select({ points: schema.users.bonusPoints }).from(schema.users).where(eq(schema.users.id, user.id)),
  ]);
  setHeader(event, 'Cache-Control', 'private, no-store');
  return {
    ...memberCatalogue(items, owned, progress),
    points: account?.points ?? 0, enabled: settings.enabled,
  };
});
