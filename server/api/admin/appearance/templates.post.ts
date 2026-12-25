import { randomUUID } from 'crypto';
import { eq } from 'drizzle-orm';
import { db, schema } from '../../../db';
import { requireAdminSession } from '../../../utils/adminAuth';
import { logAdminAction } from '../../../utils/adminLog';
import { validateBody } from '../../../utils/schemas';
import { changeThemes, themeChange, type SavedTheme } from '../../../../shared/utils/savedThemes';

export default defineEventHandler(async event => {
  const { user } = await requireAdminSession(event);
  const change = await validateBody(event, themeChange);
  const key = 'editor_themes_' + user.id;
  const { settings } = schema;
  // Serialize edits from this admin's tabs without touching the live settings or draft.
  const list = await db.transaction(async tx => {
    await tx.insert(settings).values({ key, value: '[]' }).onConflictDoNothing();
    const [row] = await tx.select().from(settings).where(eq(settings.key, key)).for('update');
    const next = changeThemes(JSON.parse(row!.value) as SavedTheme[], change, randomUUID);
    if (typeof next === 'string') {
      throw createError({ statusCode: 409, message: 'Cannot update templates', data: { reason: next } });
    }
    await tx.update(settings).set({ value: JSON.stringify(next), updatedAt: new Date() }).where(eq(settings.key, key));
    return next;
  });
  await logAdminAction(event, user, {
    action: 'appearance.template.' + change.action,
    targetType: 'template',
    targetId: change.action === 'create' ? list[0]!.id : change.id,
    summary: 'Personal template ' + change.action,
  });
  return list;
});
