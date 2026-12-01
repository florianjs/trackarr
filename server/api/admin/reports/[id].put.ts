import { db, schema } from '../../../db';
import { requireModeratorSession } from '../../../utils/adminAuth';
import { logAdminAction } from '../../../utils/adminLog';
import { eq } from 'drizzle-orm';
import { z } from 'zod';

const resolveReportSchema = z.object({
  status: z.enum(['resolved', 'dismissed']),
  resolution: z.string().max(500).optional(),
});

export default defineEventHandler(async (event) => {
  const { user } = await requireModeratorSession(event);

  const id = getRouterParam(event, 'id');
  if (!id) {
    throw createError({ statusCode: 400, message: 'Report ID required' });
  }

  const body = await readBody(event);
  const data = resolveReportSchema.parse(body);

  const report = await db.query.reports.findFirst({
    where: eq(schema.reports.id, id),
  });

  if (!report) {
    throw createError({ statusCode: 404, message: 'Report not found' });
  }

  const updated = await db
    .update(schema.reports)
    .set({
      status: data.status,
      resolution: data.resolution || null,
      resolvedBy: user.id,
      resolvedAt: new Date(),
    })
    .where(eq(schema.reports.id, id))
    .returning();

  await logAdminAction(event, user, {
    action: data.status === 'resolved' ? 'report.resolve' : 'report.dismiss',
    targetType: 'report',
    targetId: id,
    summary: `${data.status === 'resolved' ? 'Resolved' : 'Dismissed'} a report on a ${report.targetType}`,
    metadata: {
      targetType: report.targetType,
      targetId: report.targetId,
      previousStatus: report.status,
      resolution: data.resolution ?? null,
    },
  });

  return updated[0];
});
