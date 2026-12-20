import { randomBytes } from 'node:crypto';
import type { H3Event } from 'h3';
import { requireAdminSession } from './adminAuth';
import { logAdminAction } from './adminLog';
import { getSiteFavicon, getSiteLogoImage, setSetting, SETTINGS_KEYS } from './settings';
import { deleteUpload, saveUpload } from './uploads';
import { memberImage } from './memberImage';
import { rateLimit, RATE_LIMITS } from './rateLimit';

export async function uploadBrandImage(event: H3Event, kind: 'logo' | 'favicon') {
  const { user } = await requireAdminSession(event);
  await rateLimit(event, RATE_LIMITS.admin);
  const bytes = Number(getHeader(event, 'content-length'));
  if (!Number.isSafeInteger(bytes) || bytes < 1 || bytes > 576 * 1024) {
    throw createError({ statusCode: 413, message: 'Invalid payload size' });
  }
  const fields = await readMultipartFormData(event);
  const file = fields?.[0];
  if (fields?.length !== 1 || file?.name !== kind || !file.data.length || file.data.length > 512 * 1024) {
    throw createError({ statusCode: 400, message: 'Invalid image upload' });
  }

  // Never serve original bytes or a client-supplied extension on the login page.
  const data = await memberImage(file.data, kind);
  const filename = kind + '-' + randomBytes(8).toString('hex') + '.webp';
  const url = '/uploads/' + filename;
  const previous = await (kind === 'logo' ? getSiteLogoImage() : getSiteFavicon());
  await saveUpload(filename, data);
  await setSetting(kind === 'logo' ? SETTINGS_KEYS.SITE_LOGO_IMAGE : SETTINGS_KEYS.SITE_FAVICON, url);
  if (previous?.startsWith('/uploads/' + kind + '-') && /^\/uploads\/(logo|favicon)-[a-f0-9]{16}\.[a-z]+$/.test(previous)) {
    await deleteUpload(previous.slice('/uploads/'.length)).catch(() => {});
  }
  await logAdminAction(event, user, {
    action: 'branding.' + kind + '.upload',
    targetType: 'settings',
    summary: 'Uploaded a new ' + kind + ' (WebP, ' + Math.ceil(data.length / 1024) + ' KB)',
    metadata: { file: filename },
  });
  return { success: true, url };
}
