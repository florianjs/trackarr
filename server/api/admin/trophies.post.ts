import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { and, eq } from 'drizzle-orm';
import { db } from '../../db';
import { quests, trophies, uploads } from '../../db/schema';
import { rateLimit, RATE_LIMITS } from '../../utils/rateLimit';
import { requireAdminSession } from '../../utils/adminAuth';
import { logAdminAction } from '../../utils/adminLog';
import { memberImage } from '../../utils/memberImage';
import { validateBody } from '../../utils/schemas';
import { trophySchema } from '../../../shared/utils/trophies';
import { getSetting, getSettingFresh, SETTINGS_KEYS } from '../../utils/settings';

const mutation = z.discriminatedUnion('action', [
  z.object({ action: z.literal('create'), item: trophySchema }),
  z.object({ action: z.literal('update'), removeImage: z.boolean().optional(), id: z.string().max(64), item: trophySchema }),
  z.object({ action: z.literal('toggle'), id: z.string().max(64), enabled: z.boolean() }),
  z.object({ action: z.literal('delete'), id: z.string().max(64) }),
]);

export default defineEventHandler(async event => {
  await rateLimit(event, RATE_LIMITS.admin);
  const session = await requireAdminSession(event);
  const length = Number(getHeader(event, 'content-length'));
  if (!Number.isSafeInteger(length) || length < 1 || length > 320 * 1024) {
    throw createError({ statusCode: 413, message: 'Invalid payload size' });
  }
  let body: z.infer<typeof mutation>;
  let next: { name: string; data: Buffer } | undefined;
  if (getHeader(event, 'content-type')?.startsWith('multipart/form-data')) {
    const form = await readMultipartFormData(event);
    const fields = form?.find(field => field.name === 'payload');
    const file = form?.find(field => field.name === 'image');
    if (form?.length !== 2 || !fields || !file?.data.length || file.data.length > 256 * 1024) {
      throw createError({ statusCode: 400, message: 'Invalid upload' });
    }
    try {
      body = mutation.parse(JSON.parse(fields.data.toString('utf8')));
    } catch {
      throw createError({ statusCode: 400, message: 'Invalid trophy' });
    }
    if (body.action === 'delete' || body.action === 'toggle') throw createError({ statusCode: 400 });
    next = { name: 'trophy-' + randomUUID() + '.webp', data: await memberImage(file.data, 'trophy') };
  } else {
    body = await validateBody(event, mutation);
  }

  const item = await db.transaction(async tx => {
    if (next) await tx.insert(uploads).values({ ...next, contentType: 'image/webp' });
    if (body.action === 'create') {
      const [created] = await tx.insert(trophies).values({ ...body.item, id: randomUUID(), image: next?.name }).returning();
      return created!;
    }
    const where = and(eq(trophies.id, body.id), eq(trophies.deleted, false));
    const [current] = await tx.select().from(trophies).where(where).for('update');
    if (!current) throw createError({ statusCode: 404 });
    if (body.action === 'toggle') {
      const [updated] = await tx.update(trophies).set({ enabled: body.enabled }).where(where).returning();
      return updated!;
    }
    // A trophy already assigned as a quest or milestone reward cannot be
    // reclassified to shop-bought (price) or discovered (secret), otherwise a
    // member could receive ownership without paying or discovering it.
    if (body.action !== 'delete' && (body.item.metric === 'price' || body.item.secret === true)) {
      const [usedAsQuest] = await tx.select({ id: quests.id }).from(quests)
        .where(eq(quests.rewardTrophyId, current.id)).limit(1);
      if (usedAsQuest) {
        throw createError({ statusCode: 400, message: 'Trophy is used as a quest reward and cannot be reclassified' });
      }
      const ladderRaw = await getSettingFresh(SETTINGS_KEYS.STREAK_MILESTONE_LADDER, tx);
      if (ladderRaw) {
        const ladder = JSON.parse(ladderRaw);
        if (Array.isArray(ladder) && ladder.some((step: { trophyId: string | null }) => step.trophyId === current.id)) {
          throw createError({ statusCode: 400, message: 'Trophy is used as a milestone reward and cannot be reclassified' });
        }
      }
    }
    const image = next?.name ?? (body.action === 'delete' || body.removeImage ? null : current.image);
    const [updated] = await tx.update(trophies).set(body.action === 'delete'
      ? { deleted: true, image: null } : { ...body.item, image }).where(where).returning();
    if (current.image && current.image !== image) {
      await tx.delete(uploads).where(eq(uploads.name, current.image));
    }
    return updated!;
  });
  await logAdminAction(event, session.user, {
    action: 'trophy.' + body.action, targetType: 'trophy', targetId: item.id,
    summary: body.action + ' trophy ' + item.name, metadata: { metric: item.metric, target: item.target, enabled: item.enabled },
  });
  return item;
});
