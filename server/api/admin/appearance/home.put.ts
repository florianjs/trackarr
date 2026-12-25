import { randomBytes } from 'crypto';
import { eq } from 'drizzle-orm';
import type { H3Event } from 'h3';
import { z } from 'zod';
import { db, schema } from '../../../db';
import { requireAdminSession } from '../../../utils/adminAuth';
import { logAdminAction } from '../../../utils/adminLog';
import { optimizePoster } from '../../../utils/poster';
import { MAX_JSON_BODY_BYTES } from '../../../utils/requestGuards';
import { validateBody } from '../../../utils/schemas';
import { forgetSetting, setSetting, SETTINGS_KEYS } from '../../../utils/settings';
import { homeSchema, parseAppearance, type HomeSettings } from '../../../../shared/utils/appearance';
import { detectImage } from '../../../../shared/utils/imageType';
import { QUEST_IMAGE_BYTES, QUEST_IMAGE_RE } from '../../../../shared/utils/questBackgrounds';

const request = z.object({ home: homeSchema, publish: z.boolean() });

async function readHome(event: H3Event): Promise<{ home: HomeSettings; publish: boolean; image?: Buffer }> {
  if (!getHeader(event, 'content-type')?.toLowerCase().startsWith('multipart/form-data')) {
    return validateBody(event, request);
  }

  // The editor only sends the original file when publishing.
  const form = await readMultipartFormData(event);
  const json = form?.find(field => field.name === 'home')?.data;
  const file = form?.find(field => field.name === 'image')?.data;
  if (form?.length !== 2 || !json?.length || !file?.length) {
    throw createError({ statusCode: 400, message: 'Expected home settings and an image' });
  }
  if (json.length > MAX_JSON_BODY_BYTES || file.length > QUEST_IMAGE_BYTES) {
    throw createError({ statusCode: 413, message: 'File or settings too large' });
  }
  let home: HomeSettings;
  try {
    home = homeSchema.parse(JSON.parse(json.toString('utf8')));
  } catch {
    throw createError({ statusCode: 400, message: 'Invalid home settings' });
  }
  const type = detectImage(file);
  if (!type || type.animated) throw createError({ statusCode: 400, message: 'Expected a still PNG, JPEG or WebP' });
  const image = await optimizePoster(file, 'banner').catch(() => {
    throw createError({ statusCode: 400, message: 'Invalid image' });
  });
  return { home, publish: true, image };
}

export default defineEventHandler(async (event) => {
  const { user } = await requireAdminSession(event);
  const { home, publish, image } = await readHome(event);
  const key = 'home_draft_' + home.design;

  // Commit the new file, settings and old file removal together.
  await db.transaction(async tx => {
    const [current] = await tx.select().from(schema.settings)
      .where(eq(schema.settings.key, SETTINGS_KEYS.APPEARANCE)).for('update');
    const live = parseAppearance(current?.value);
    const previous = live.home.questImage;
    if (home.questImage && home.questImage !== previous) {
      throw createError({ statusCode: 409, message: 'Quest image changed. Reload the editor.' });
    }
    // Older clients omit the field. Only an explicit null removes the image.
    if (home.questImage === undefined && previous) home.questImage = previous;
    if (image) {
      const name = `quest-${randomBytes(8).toString('hex')}.webp`;
      await tx.insert(schema.uploads).values({ name, contentType: 'image/webp', data: image });
      home.questImage = '/uploads/' + name;
    }
    if (!home.questImage && home.sections?.some(row => row.id === 'quests' && row.options?.questBackdrop === 'custom')) {
      throw createError({ statusCode: 400, message: 'Missing quest image' });
    }
    await setSetting(key, JSON.stringify(home), tx);
    if (!publish) return;
    await setSetting(SETTINGS_KEYS.APPEARANCE, JSON.stringify({ ...live, home }), tx);
    if (previous && previous !== home.questImage && QUEST_IMAGE_RE.test(previous)) {
      await tx.delete(schema.uploads).where(eq(schema.uploads.name, previous.slice('/uploads/'.length)));
    }
  });
  forgetSetting(key);
  if (publish) forgetSetting(SETTINGS_KEYS.APPEARANCE);
  await logAdminAction(event, user, {
    action: publish ? 'appearance.home.publish' : 'appearance.home.draft',
    targetType: 'settings',
    targetId: home.design,
    summary: (publish ? 'Published home design ' : 'Saved home draft ') + home.design,
  });
  return home;
});
