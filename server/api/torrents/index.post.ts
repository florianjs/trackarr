import { batchAnimationPoster, parseAnimationPoster } from '../../utils/animationPosters';
import { batchPoster } from '../../utils/tmdb';
import { MAX_TORRENT_BYTES, prepareSeed } from '../../../shared/utils/release/crossSeed';
import { MAX_UPLOAD_TAGS, MAX_UPLOAD_SCREENSHOTS, MAX_SCREENSHOT_BYTES } from '../../../shared/utils/release/uploadLimits';
import { isDemoMode } from '../../utils/demo';
import { requireRolePermission, lockRoleRules, refreshMemberRoles } from '~~/server/utils/memberRoles';
import { and, eq, gt, inArray, sql } from 'drizzle-orm';
import { PANIC_LOCK_ID } from '../../utils/panic';
import { MAX_MULTIPART_BODY_BYTES } from '../../utils/requestGuards';
import { memberImage } from '../../utils/memberImage';
import { db, schema } from '../../db';
import { randomBytes, randomUUID } from 'crypto';
import parseTorrent from 'parse-torrent';
import { z } from 'zod';
import { rateLimit, RATE_LIMITS } from '../../utils/rateLimit';
import { normalizeTorrent, type NormalizedTorrent } from '../../utils/torrentFile';
import { parseMediaIds } from '../../../shared/utils/mediaIds';
import { awardUploadBonus } from '../../utils/bonus';
import { recordApprovedUpload } from '../../utils/quests';
import { requireUploader } from '../../utils/uploaderAuth';
import { delegatedMembers } from '../../utils/delegatedRequest';
import { MAX_DOWNLOAD_ROLES, validateDownloadRoleIds } from '../../utils/downloadRoles';
import type { H3Event, MultiPartData } from 'h3';

// Room for a full MediaInfo report (upload assistant)
const MAX_DESCRIPTION_LENGTH = 50000;
const MAX_NAME_LENGTH = 255;
const tagIdsSchema = z.array(z.uuid()).max(MAX_UPLOAD_TAGS);
const downloadRoleIdsSchema = z.array(z.uuid()).max(MAX_DOWNLOAD_ROLES);

export default defineEventHandler(event => publishTorrent(event));

export async function publishTorrent(event: H3Event, delegatedForm?: MultiPartData[]) {
  // Signed-in user, or API key for the upload CLI
  const user = await requireUploader(event);

  const role = await requireRolePermission(user, 'canUpload');
  // The catalogue importer shares all upload checks. Only administrators
  // have a separate, higher budget for rebuilding an instance.
  const importing = getHeader(event, 'x-trackarr-import') === '1';
  await rateLimit(event, importing && user.isAdmin
    ? { windowSec: 60, maxRequests: 240, prefix: 'admin-import' }
    : RATE_LIMITS.mutation);

  // Panic mode: restore could not unpack a torrent stored in clear
  const [panic] = await db.select().from(schema.panicState).limit(1);
  if (panic?.isEncrypted) {
    throw createError({ statusCode: 503, message: 'Uploads are disabled while the site is locked' });
  }

  const contentLength = delegatedForm
    ? delegatedForm.reduce((total, part) => total + part.data.length, 0)
    : Number(getHeader(event, 'content-length') || 0);
  if (!contentLength) {
    throw createError({ statusCode: 411, message: 'Content-Length required' });
  }
  if (contentLength > MAX_MULTIPART_BODY_BYTES) {
    throw createError({ statusCode: 413, message: 'Upload too large (max 11MB)' });
  }

  // REST has already parsed and bounded the external body. Its decoded
  // parts only enter here through the registered internal upload action.
  const formData = delegatedForm ?? await readMultipartFormData(event);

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
  const versionOf = field('versionOf');
  if (versionOf && !/^[a-f0-9]{40}$/.test(versionOf)) throw createError({statusCode:400, message:'Invalid source'});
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

  const captures = formData.filter(f => f.name === 'screenshot');
  if (file.data.length > MAX_TORRENT_BYTES || captures.length > MAX_UPLOAD_SCREENSHOTS ||
      captures.some(f => f.data.length > MAX_SCREENSHOT_BYTES)) {
    throw createError({ statusCode: 413, message: 'Maximum 5 MB per torrent and 12 screenshots of 1 MB each' });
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

  const downloadRoleIdsRaw = field('downloadRoleIds');
  const downloadRoleIdsSupplied = downloadRoleIdsRaw !== undefined;
  let requestedDownloadRoleIds: string[] = [];
  if (downloadRoleIdsSupplied) {
    let raw: unknown;
    try {
      raw = JSON.parse(downloadRoleIdsRaw);
    } catch {
      raw = null;
    }
    const parsedRoles = downloadRoleIdsSchema.safeParse(raw);
    if (!parsedRoles.success) {
      throw createError({ statusCode: 400, message: 'Invalid download roles' });
    }
    requestedDownloadRoleIds = parsedRoles.data;
  }

  if (importing) {
    // Limit the admin import budget to sanitized private v1 metadata.
    let valid = false;
    try {
      valid = !captures.length && file.data.equals(prepareSeed(file.data, 'rescue', '').torrent);
    } catch { /* malformed or unsafe */ }
    if (!valid) throw createError({ statusCode: 400, message: 'Invalid seed import' });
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
    columns: { id: true, infoHash: true, name: true, size: true, isApproved: true, isActive: true, uploaderId: true },
  });

  if (existing) {
    if (!existing.isActive || (!existing.isApproved && existing.uploaderId !== user.id)) {
      throw createError({ statusCode: 409, message: 'Unavailable release' });
    }
    // Only what the uploader's own file already tells: the existing row may
    // be another user's pending torrent (description, uploader, status)
    return {
      success: true,
      created: false,
      message: 'Torrent already exists',
      data: {
        id: existing.id,
        infoHash: existing.infoHash,
        name: existing.name,
        size: existing.size,
        magnetLink: isDemoMode() ? undefined : generateMagnetLink(infoHash, name),
      },
    };
  }

  // Insert new torrent
  const id = randomUUID();
  const now = new Date();

  const canBypassModeration = user.isAdmin || user.isModerator || !!role?.skip;

  // Fetch artwork only for a new release, before taking any database locks.
  // A transient provider failure must not discard the user's edited description.
  const posterKind = importing && field('tmdbPosterKind');
  const selection = importing && field('animationPoster');
  if (selection && (posterKind || delegatedForm || getHeader(event, 'authorization'))) {
    throw createError({ statusCode: 400, message: 'Invalid animation poster request' });
  }
  const animation = selection ? parseAnimationPoster(selection) : null;
  let poster: { name: string; data: Buffer; contentType: string } | undefined;
  if (posterKind && (!media.ids.tmdbId || (posterKind !== 'movie' && posterKind !== 'tv'))) {
    throw createError({ statusCode: 400, message: 'Invalid TMDB poster selection' });
  }
  if (animation || posterKind) {
    try {
      const data = animation
        ? await batchAnimationPoster(animation)
        : await batchPoster(media.ids.tmdbId!, posterKind as 'movie' | 'tv');
      if (data) {
        poster = { name: 'poster-' + randomBytes(8).toString('hex') + '.webp', data, contentType: 'image/webp' };
      }
    } catch { /* report the missing poster separately below */ }
  }

  const pictures: (typeof schema.torrentScreenshots.$inferInsert)[] = [];
  for (const capture of captures) {
    const data = await memberImage(capture.data, 'shot');
    pictures.push({ name: 'shot-' + randomUUID() + '.webp', torrentId: id, data });
  }
  const gallery = pictures.map(({ name }) => {
    const url = '/uploads/' + name;
    return `[url=${url}][img]${url}[/img][/url]`;
  });
  const body = [description, gallery.length ? '[center]' + gallery.join(' ') + '[/center]' : ''].filter(Boolean).join('\n\n');
  if (body.length > MAX_DESCRIPTION_LENGTH) throw createError({ statusCode: 400, message: 'Description too long' });

  let downloadRoleIds: string[] = [];
  await db.transaction(async tx => {
    // The site can be locked while the uploaded images are being processed.
    await tx.execute(sql`select pg_advisory_xact_lock_shared(${PANIC_LOCK_ID})`);
    const [state] = await tx.select().from(schema.panicState).limit(1);
    if (state?.isEncrypted) throw createError({ statusCode: 503, message: 'Uploads are disabled while the site is locked' });
    const delegated = delegatedMembers.get(event);
    if (delegated) {
      // Artwork can take long enough for an OAuth connection to be revoked,
      // including a complete lock and restore cycle.
      const { mcpConnections } = schema;
      const [connection] = await tx.select({ id: mcpConnections.id }).from(mcpConnections).where(and(
        eq(mcpConnections.id, delegated.connectionId), eq(mcpConnections.userId, user.id),
        eq(mcpConnections.sessionVersion, delegated.session.sessionVersion), gt(mcpConnections.expiresAt, new Date()),
      )).limit(1).for('share');
      if (!connection) throw createError({ statusCode: 401, message: 'OAuth connection was revoked or expired' });
    }
    if (canBypassModeration || downloadRoleIdsSupplied) await lockRoleRules(tx);
    if (downloadRoleIdsSupplied) {
      downloadRoleIds = await validateDownloadRoleIds(tx, requestedDownloadRoleIds);
    }
    let versionGroup: string | null = null;
    if (versionOf) {
      const original = await tx.query.torrents.findFirst({
        where: (t,{eq}) => eq(t.infoHash,versionOf),
        columns: { id:true, versionGroup:true, isApproved:true, isActive:true, imdbId:true, tmdbId:true, tvdbId:true },
      });
      if (!original?.isActive || !original.isApproved) throw createError({statusCode:404,message:'Unknown source'});
      // A local reference works for independent productions with no public IDs.
      if ((['imdbId','tmdbId','tvdbId'] as const).some(id =>
        original[id] && media.ids[id] && original[id] !== media.ids[id]
      )) throw createError({statusCode:400,message:'Conflicting media identifiers'});
      versionGroup = original.versionGroup ?? original.id;
    }
    if (poster) await tx.insert(schema.uploads).values(poster);
    const [created] = await tx.insert(schema.torrents).values({
      versionGroup,
      id,
      infoHash,
      name,
      size: totalSize,
      description: body || null,
      torrentData: normalized.data,
      poster: poster?.name ?? null,
      ...media.ids,
      downloadRoleIds,
      uploaderId: user.id, // Set uploader from authenticated user
      categoryId: categoryId || null,
      isActive: true,
      isApproved: canBypassModeration,
      createdAt: now,
    }).onConflictDoNothing().returning({ id: schema.torrents.id });
    if (!created) throw createError({ statusCode: 409, message: 'Concurrent upload, check catalogue again' });
    if (normalized.fingerprint) {
      await tx.insert(schema.seedFingerprints).values({ infoHash, fingerprint: normalized.fingerprint });
    }

    // Initialize stats
    await tx.insert(schema.torrentStats).values({
      infoHash,
      seeders: 0,
      leechers: 0,
      completed: 0,
      updatedAt: now,
    });

    if (canBypassModeration) {
      await recordApprovedUpload(tx, user.id, now.getTime());
      await refreshMemberRoles(tx, [user.id]);
    }
    if (pictures.length) await tx.insert(schema.torrentScreenshots).values(pictures);
    // Keep the gallery, known tags and publication in one commit.
    if (tagIds.length) {
      const known = await tx.select({ tagId:schema.tags.id }).from(schema.tags)
        .where(inArray(schema.tags.id,tagIds)).for('share');
      if (known.length) await tx.insert(schema.torrentTags).values(known.map(row => ({torrentId:id,...row})));
    }
  });

  if (canBypassModeration) {
    await awardUploadBonus(db, { id, infoHash, uploaderId: user.id, name }).catch((err) =>
      console.error('[Bonus] Upload bonus failed:', err)
    );
  }

  const torrent = {
    id,
    infoHash,
    name,
    size: totalSize,
    isActive: true,
    isApproved: canBypassModeration,
    createdAt: now.toISOString(),
    magnetLink: isDemoMode() ? undefined : generateMagnetLink(infoHash, name),
  };

  // The uploaded file has no personal announce URL (and a different hash if
  // it was not private): the uploader must seed the file served by the site.
  const seedHint = isDemoMode() ? ' Downloads are disabled on the demo.' : normalized.madePrivate
    ? ' The private flag was added, so the info hash changed: download the .torrent from the site and seed that file.'
    : ' Download the .torrent from the site to seed it with your passkey.';

  return {
    success: true,
    created: true,
    message:
      (canBypassModeration
        ? 'Torrent created successfully.'
        : 'Torrent uploaded and pending moderation approval.') + seedHint,
    data: { ...torrent, madePrivate: normalized.madePrivate, posterFailed: Boolean(posterKind || animation) && !poster },
  };
}

function generateMagnetLink(infoHash: string, name: string): string {
  const trackerUrl =
    process.env.TRACKER_HTTP_URL || 'http://localhost:8080/announce';
  const encodedName = encodeURIComponent(name);
  return `magnet:?xt=urn:btih:${infoHash}&dn=${encodedName}&tr=${encodeURIComponent(trackerUrl)}`;
}
