import { and, eq, or, sql } from 'drizzle-orm';
import { db, schema } from '../../db';
import { readUpload, uploadMimeType } from '../../utils/uploads';

/**
 * GET /uploads/[name]
 * Serve uploaded files from the database (legacy disk files as fallback)
 */
export default defineEventHandler(async (event) => {
  const name = getRouterParam(event, 'name');

  if (!name || name.includes('..') || name.includes('/')) {
    throw createError({
      statusCode: 400,
      statusMessage: 'Invalid filename',
    });
  }

  if (name.startsWith('launch-')) {
    const { serveLaunchMedia } = await import('../../utils/serveLaunchMedia');
    return serveLaunchMedia(event, name);
  }
  const shot = name.startsWith('shot-');
  const artwork = name.startsWith('poster-') || name.startsWith('banner-');
  const memberOnly = shot || artwork || /^(avatar|trophy|quest)-/.test(name);
  let data: Buffer | null;
  if (shot || artwork) {
    const { user } = await requireAuthSession(event);
    const { torrentScreenshots: shots, torrents, uploads } = schema;
    const visible = and(eq(torrents.isActive, true),
      user.isAdmin || user.isModerator ? undefined : or(eq(torrents.isApproved, true), eq(torrents.uploaderId, user.id)));
    // Read the file and verify its current association in the same statement.
    // The panic transaction unlinks artwork and locks the screenshot gallery.
    const unlocked = sql`not exists (select 1 from ${schema.panicState} where ${schema.panicState.isEncrypted})`;
    const [image] = shot
      ? await db.select({ data: shots.data }).from(shots)
        .innerJoin(torrents, eq(torrents.id, shots.torrentId))
        .where(and(eq(shots.name, name), visible, unlocked)).limit(1)
      : await db.select({ data: uploads.data }).from(uploads)
        .innerJoin(torrents, eq(name.startsWith('poster-') ? torrents.poster : torrents.banner, uploads.name))
        .where(and(eq(uploads.name, name), visible, unlocked)).limit(1);
    data = image?.data ?? null;
  } else {
    if (memberOnly) await requireAuthSession(event);
    data = await readUpload(name);
  }
  if (!data) {
    throw createError({ statusCode: 404, statusMessage: 'File not found' });
  }

  const mimeType = uploadMimeType(name);
  if (mimeType) {
    setHeader(event, 'Content-Type', mimeType);
  }

  // Uploaded SVGs can carry scripts: never let them run on our origin
  setHeader(event, 'X-Content-Type-Options', 'nosniff');
  setHeader(
    event,
    'Content-Security-Policy',
    "default-src 'none'; img-src 'self' data:; style-src 'unsafe-inline'; sandbox"
  );
  setHeader(event, 'Content-Length', data.length);
  setHeader(event, 'Cache-Control', memberOnly ? 'private, no-store' : 'public, max-age=86400, immutable');
  return data;
});
