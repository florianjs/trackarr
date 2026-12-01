import { db, schema } from '../../db';
import { randomUUID } from 'crypto';
import parseTorrent from 'parse-torrent';
import { z } from 'zod';
import { rateLimit, RATE_LIMITS } from '../../utils/rateLimit';
import { normalizeTorrent, type NormalizedTorrent } from '../../utils/torrentFile';
import { parseMediaIds } from '../../../shared/utils/mediaIds';
import { awardUploadBonus } from '../../utils/bonus';
import { requireUploader } from '../../utils/uploaderAuth';

// readMultipartFormData buffers the whole body: reject oversized requests first
const MAX_UPLOAD_BYTES = 5 * 1024 * 1024;
// Room for a full MediaInfo report (upload assistant)
const MAX_DESCRIPTION_LENGTH = 50000;
const MAX_NAME_LENGTH = 255;
const tagIdsSchema = z.array(z.uuid()).max(20);

export default defineEventHandler(async (event) => {
  // Signed-in user, or API key for the upload CLI
  const user = await requireUploader(event);

  // Rate limit uploads
  await rateLimit(event, RATE_LIMITS.mutation);

  // Panic mode: restore could not unpack a torrent stored in clear
  const [panic] = await db.select().from(schema.panicState).limit(1);
  if (panic?.isEncrypted) {
    throw createError({ statusCode: 503, message: 'Uploads are disabled while the site is locked' });
  }

  const contentLength = Number(getHeader(event, 'content-length') || 0);
  if (!contentLength) {
    throw createError({ statusCode: 411, message: 'Content-Length required' });
  }
  if (contentLength > MAX_UPLOAD_BYTES) {
    throw createError({ statusCode: 413, message: 'Upload too large (max 5MB)' });
  }

  // Read multipart form data
  const formData = await readMultipartFormData(event);

  if (!formData || formData.length === 0) {
    throw createError({
      statusCode: 400,
      message: 'No file uploaded',
    });
  }

  const file = formData.find(
    (f) => f.name === 'torrent' || f.filename?.endsWith('.torrent')
  );
  const categoryId = formData
    .find((f) => f.name === 'categoryId')
    ?.data.toString();
  const description = formData
    .find((f) => f.name === 'description')
    ?.data.toString();
  const tagsRaw = formData.find((f) => f.name === 'tags')?.data.toString();
  const field = (name: string) =>
    formData.find((f) => f.name === name)?.data.toString();
  // Optional display name replacing the one embedded in the file (#42)
  const customName = field('name')?.trim();
  const media = parseMediaIds({
    imdbId: field('imdbId'),
    tmdbId: field('tmdbId'),
    tvdbId: field('tvdbId'),
  });

  if (!file || !file.data) {
    throw createError({
      statusCode: 400,
      message: 'No .torrent file found in request',
    });
  }

  if (media.invalid.length > 0) {
    throw createError({
      statusCode: 400,
      message: `Invalid ${media.invalid.join(', ')}`,
    });
  }

  if (customName && customName.length > MAX_NAME_LENGTH) {
    throw createError({
      statusCode: 400,
      message: `Name too long (max ${MAX_NAME_LENGTH} characters)`,
    });
  }

  if (description && description.length > MAX_DESCRIPTION_LENGTH) {
    throw createError({
      statusCode: 400,
      message: `Description too long (max ${MAX_DESCRIPTION_LENGTH} characters)`,
    });
  }

  if (categoryId && !z.uuid().safeParse(categoryId).success) {
    throw createError({ statusCode: 400, message: 'Invalid category' });
  }

  let tagIds: string[] = [];
  if (tagsRaw) {
    let raw: unknown;
    try {
      raw = JSON.parse(tagsRaw);
    } catch {
      raw = null;
    }
    const parsedTags = tagIdsSchema.safeParse(raw);
    if (!parsedTags.success) {
      throw createError({ statusCode: 400, message: 'Invalid tags' });
    }
    tagIds = parsedTags.data;
  }

  // Parse the torrent file
  let parsed: Awaited<ReturnType<typeof parseTorrent>>;
  try {
    parsed = await parseTorrent(file.data);
  } catch (_err) {
    throw createError({
      statusCode: 400,
      message: 'Invalid torrent file',
    });
  }

  if (!parsed.infoHash) {
    throw createError({
      statusCode: 400,
      message: 'Could not extract info hash from torrent',
    });
  }

  // Store a private, announce-free copy. Its info hash is what clients will
  // announce, so it must be the one saved in the DB (see issue #49).
  let normalized: NormalizedTorrent;
  try {
    normalized = normalizeTorrent(file.data);
  } catch {
    throw createError({
      statusCode: 400,
      message: 'Invalid torrent file',
    });
  }

  const infoHash = normalized.infoHash;
  const name = customName || parsed.name || file.filename || 'Unknown';
  // The name inside the file is as untrusted as the custom one: it is listed
  // on every page and searched on every query
  if (name.length > MAX_NAME_LENGTH) {
    throw createError({
      statusCode: 400,
      message: `Torrent name too long (max ${MAX_NAME_LENGTH} characters): set a shorter name`,
    });
  }

  // Calculate total size
  let totalSize = 0;
  if (parsed.length) {
    totalSize = parsed.length;
  } else if (parsed.files && Array.isArray(parsed.files)) {
    totalSize = parsed.files.reduce((sum, f) => sum + (f.length || 0), 0);
  }

  // Check if torrent already exists
  const existing = await db.query.torrents.findFirst({
    where: (t, { eq }) => eq(t.infoHash, infoHash),
    // Raw .torrent blob embeds the uploader's announce URL (passkey)
    columns: { torrentData: false },
  });

  if (existing) {
    // Only what the uploader's own file already tells: the existing row may
    // be another user's pending torrent (description, uploader, status)
    return {
      success: true,
      message: 'Torrent already exists',
      data: {
        id: existing.id,
        infoHash: existing.infoHash,
        name: existing.name,
        size: existing.size,
        magnetLink: generateMagnetLink(infoHash, name),
      },
    };
  }

  // Insert new torrent
  const id = randomUUID();
  const now = new Date();

  // Check if user can bypass moderation (admins, mods, or users with permission via role)
  // Need to fetch user's role to check permissions
  const userWithRole = await db.query.users.findFirst({
    where: (u, { eq }) => eq(u.id, user.id),
    with: {
      role: true,
    },
  });

  const canBypassModeration =
    user.isAdmin ||
    user.isModerator ||
    (userWithRole?.role?.canUploadWithoutModeration ?? false);

  await db.insert(schema.torrents).values({
    id,
    infoHash,
    name,
    size: totalSize,
    description: description || null,
    torrentData: normalized.data,
    ...media.ids,
    uploaderId: user.id, // Set uploader from authenticated user
    categoryId: categoryId || null,
    isActive: true,
    isApproved: canBypassModeration,
    createdAt: now,
  });

  // Initialize stats
  await db.insert(schema.torrentStats).values({
    infoHash,
    seeders: 0,
    leechers: 0,
    completed: 0,
    updatedAt: now,
  });

  if (canBypassModeration) {
    await awardUploadBonus(db, { id, infoHash, uploaderId: user.id, name }).catch((err) =>
      console.error('[Bonus] Upload bonus failed:', err)
    );
  }

  // Add tags if provided (unknown tag ids are ignored)
  if (tagIds.length > 0) {
    try {
      await db.insert(schema.torrentTags).values(
        tagIds.map((tagId) => ({
          torrentId: id,
          tagId,
        }))
      );
    } catch {
      // Ignore tags that do not exist
    }
  }

  const torrent = {
    id,
    infoHash,
    name,
    size: totalSize,
    isActive: true,
    isApproved: canBypassModeration,
    createdAt: now.toISOString(),
    magnetLink: generateMagnetLink(infoHash, name),
  };

  // The uploaded file has no personal announce URL (and a different hash if
  // it was not private): the uploader must seed the file served by the site.
  const seedHint = normalized.madePrivate
    ? ' The private flag was added, so the info hash changed: download the .torrent from the site and seed that file.'
    : ' Download the .torrent from the site to seed it with your passkey.';

  return {
    success: true,
    message:
      (canBypassModeration
        ? 'Torrent created successfully.'
        : 'Torrent uploaded and pending moderation approval.') + seedHint,
    data: { ...torrent, madePrivate: normalized.madePrivate },
  };
});

function generateMagnetLink(infoHash: string, name: string): string {
  const trackerUrl =
    process.env.TRACKER_HTTP_URL || 'http://localhost:8080/announce';
  const encodedName = encodeURIComponent(name);
  return `magnet:?xt=urn:btih:${infoHash}&dn=${encodedName}&tr=${encodeURIComponent(trackerUrl)}`;
}
