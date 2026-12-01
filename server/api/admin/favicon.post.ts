import { requireAdminSession } from '../../utils/adminAuth';
import { logAdminAction } from '../../utils/adminLog';
import { setSetting, SETTINGS_KEYS } from '../../utils/settings';
import { deleteUpload, saveUpload } from '../../utils/uploads';
import { randomBytes } from 'crypto';

/**
 * POST /api/admin/favicon
 * Upload a custom favicon (admin only)
 */
export default defineEventHandler(async (event) => {
  const session = await requireAdminSession(event);

  const formData = await readMultipartFormData(event);
  if (!formData || formData.length === 0) {
    console.error('[Favicon Upload] No form data received');
    throw createError({
      statusCode: 400,
      statusMessage: 'No file uploaded',
    });
  }

  const file = formData.find((f) => f.name === 'favicon');
  if (!file || !file.data) {
    console.error('[Favicon Upload] No favicon file found in form data');
    throw createError({
      statusCode: 400,
      statusMessage: 'No favicon file found in upload',
    });
  }

  // Validate file type
  const allowedTypes = [
    'image/png',
    'image/x-icon',
    'image/vnd.microsoft.icon',
    'image/svg+xml',
    'image/webp',
  ];
  const mimeType = file.type || '';
  if (!allowedTypes.includes(mimeType)) {
    throw createError({
      statusCode: 400,
      statusMessage: `Invalid file type: ${mimeType}. Allowed: PNG, ICO, SVG, WebP`,
    });
  }

  // Validate file size (max 1MB for favicons)
  const maxSize = 1 * 1024 * 1024;
  if (file.data.length > maxSize) {
    throw createError({
      statusCode: 400,
      statusMessage: 'File too large. Maximum size: 1MB',
    });
  }

  // Get file extension
  const extMap: Record<string, string> = {
    'image/png': 'png',
    'image/x-icon': 'ico',
    'image/vnd.microsoft.icon': 'ico',
    'image/svg+xml': 'svg',
    'image/webp': 'webp',
  };
  const ext = extMap[mimeType] || 'png';

  // Generate unique filename
  const filename = `favicon-${randomBytes(8).toString('hex')}.${ext}`;

  // Get current favicon to delete old one
  const { getSiteFavicon } = await import('../../utils/settings');
  const currentFavicon = await getSiteFavicon();

  // Save file
  await saveUpload(filename, file.data);

  // File URL (relative to public folder)
  const fileUrl = `/uploads/${filename}`;

  // Save to settings
  await setSetting(SETTINGS_KEYS.SITE_FAVICON, fileUrl);

  // Delete old favicon if it exists and is in uploads folder
  // Only delete files we generated ourselves: the setting is admin-editable
  // and a crafted value like /uploads/../../x must never reach unlink.
  const oldName = currentFavicon?.startsWith('/uploads/')
    ? currentFavicon.slice('/uploads/'.length)
    : null;
  if (oldName && /^(logo|favicon)-[a-f0-9]{16}\.[a-z]+$/.test(oldName)) {
    await deleteUpload(oldName).catch(() => {
      // Ignore deletion errors
    });
  }

  await logAdminAction(event, session.user, {
    action: 'branding.favicon.upload',
    targetType: 'settings',
    summary: `Uploaded a new favicon (${ext}, ${Math.ceil(file.data.length / 1024)} KB)`,
    metadata: { file: filename },
  });

  return {
    success: true,
    url: fileUrl,
  };
});
