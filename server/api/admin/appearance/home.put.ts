import { randomBytes } from 'crypto';
import { eq } from 'drizzle-orm';
import type { H3Event } from 'h3';
import { z } from 'zod';
import { db, schema } from '../../../db';
import { requireAdminSession } from '../../../utils/adminAuth';
import { logAdminAction } from '../../../utils/adminLog';
import { knownTexts, logGeneralUpdate, mergeGeneral, settleQuestImage } from '../../../utils/appearancePublication';
import { optimizePoster } from '../../../utils/poster';
import { MAX_JSON_BODY_BYTES } from '../../../utils/requestGuards';
import { validateBody } from '../../../utils/schemas';
import { forgetSetting, lockAppearance, setSetting, SETTINGS_KEYS } from '../../../utils/settings';
import { appearanceSchema, homeSchema, type Appearance } from '../../../../shared/utils/appearance';
import { detectImage } from '../../../../shared/utils/imageType';
import { QUEST_IMAGE_BYTES, QUEST_IMAGE_RE } from '../../../../shared/utils/questBackgrounds';

const request = z.object({
  home: homeSchema,
  publish: z.boolean(),
  // The image this publication replaces or removes, as the editor last saw it
  replaces: z.string().regex(QUEST_IMAGE_RE).nullish(),
  // The other settings of the visual editor: both go live together, or neither
  appearance: appearanceSchema.omit({ home: true }).optional(),
}).refine(body => body.publish || !body.appearance);
type HomeRequest = z.infer<typeof request> & { image?: Buffer };

async function readHome(event: H3Event): Promise<HomeRequest> {
  if (!getHeader(event, 'content-type')?.toLowerCase().startsWith('multipart/form-data')) {
    return validateBody(event, request);
  }

  // The editor only sends the original file when publishing.
  const form = await readMultipartFormData(event);
  const json = form?.find(field => field.name === 'home')?.data;
  const file = form?.find(field => field.name === 'image')?.data;
  const general = form?.find(field => field.name === 'appearance')?.data;
  if (!json?.length || !file?.length || form?.length !== (general ? 3 : 2)) {
    throw createError({ statusCode: 400, message: 'Expected home settings and an image' });
  }
  if (json.length + (general?.length ?? 0) > MAX_JSON_BODY_BYTES || file.length > QUEST_IMAGE_BYTES) {
    throw createError({ statusCode: 413, message: 'File or settings too large' });
  }
  let settings: HomeRequest;
  try {
    settings = request.parse({
      home: JSON.parse(json.toString('utf8')),
      publish: true,
      appearance: general && JSON.parse(general.toString('utf8')),
    });
  } catch {
    throw createError({ statusCode: 400, message: 'Invalid home settings' });
  }
  const type = detectImage(file);
  if (!type || type.animated) throw createError({ statusCode: 400, message: 'Expected a still PNG, JPEG or WebP' });
  const image = await optimizePoster(file, 'banner').catch(() => {
    throw createError({ statusCode: 400, message: 'Invalid image' });
  });
  return { ...settings, image };
}

/**
 * PUT /api/admin/appearance/home
 * Save a home draft or publish it, alone or with the other settings of the
 * visual editor. Returns the home, or the whole appearance when both were sent.
 */
export default defineEventHandler(async (event) => {
  const { user } = await requireAdminSession(event);
  const { home: sent, publish, replaces, appearance: general, image } = await readHome(event);
  const key = 'home_draft_' + sent.design;
  const texts = general && await knownTexts(general.texts);

  // Commit the new file, settings and old file removal together.
  const { current, next } = await db.transaction(async tx => {
    const live = await lockAppearance(tx);
    const previous = live.home.questImage;
    const home = settleQuestImage(sent, live.home, { publish, uploading: Boolean(image), replaces });
    if (!home) {
      throw createError({ statusCode: 409, message: 'Quest image changed. Check it, then publish again.' });
    }
    if (image) {
      const name = `quest-${randomBytes(8).toString('hex')}.webp`;
      await tx.insert(schema.uploads).values({ name, contentType: 'image/webp', data: image });
      home.questImage = '/uploads/' + name;
    }
    if (!home.questImage && home.sections?.some(row => row.id === 'quests' && row.options?.questBackdrop === 'custom')) {
      throw createError({ statusCode: 400, message: 'Missing quest image' });
    }
    const next: Appearance = { ...(general && texts ? mergeGeneral(live, general, texts) : live), home };
    await setSetting(key, JSON.stringify(home), tx);
    if (publish) {
      await setSetting(SETTINGS_KEYS.APPEARANCE, JSON.stringify(next), tx);
      if (previous && previous !== home.questImage && QUEST_IMAGE_RE.test(previous)) {
        await tx.delete(schema.uploads).where(eq(schema.uploads.name, previous.slice('/uploads/'.length)));
      }
    }
    return { current: live, next };
  });
  forgetSetting(key);
  if (publish) forgetSetting(SETTINGS_KEYS.APPEARANCE);
  if (general) await logGeneralUpdate(event, user, current, next);
  await logAdminAction(event, user, {
    action: publish ? 'appearance.home.publish' : 'appearance.home.draft',
    targetType: 'settings',
    targetId: next.home.design,
    summary: (publish ? 'Published home design ' : 'Saved home draft ') + next.home.design,
  });
  return general ? next : next.home;
});
