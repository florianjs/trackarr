/**
 * PATCH /api/torrents/:hash
 * Update torrent description and/or category
 * Owner, moderator, or admin can edit
 */
import { and, eq, sql } from 'drizzle-orm';
import { db } from '../../../db';
import { torrents, categories, panicState } from '../../../db/schema';
import { requireAuthSession } from '../../../utils/adminAuth';
import { rateLimit, RATE_LIMITS } from '../../../utils/rateLimit';
import { PANIC_LOCK_ID } from '../../../utils/panic';
import { logAdminAction } from '../../../utils/adminLog';
import { ownedOrStaff, torrentChanged } from '../../../utils/torrentWriter';
import { lockRoleRules } from '../../../utils/memberRoles';
import { z } from 'zod';
import { parseMediaIds } from '../../../../shared/utils/mediaIds';
import { MAX_DOWNLOAD_ROLES, validateDownloadRoleIds } from '../../../utils/downloadRoles';

const mediaIdSchema = z.union([z.string().max(200), z.number()]).nullable().optional();

const patchSchema = z.object({
  name: z.string().trim().min(1).max(255).optional(),
  imdbId: mediaIdSchema,
  tmdbId: mediaIdSchema,
  tvdbId: mediaIdSchema,
  description: z.string().max(50000).nullable().optional(),
  categoryId: z.union([z.uuid(), z.literal('')]).nullable().optional(),
  downloadRoleIds: z.array(z.uuid()).max(MAX_DOWNLOAD_ROLES).optional(),
});

export default defineEventHandler(async (event) => {
  // Rate limit mutations
  await rateLimit(event, RATE_LIMITS.mutation);

  // Require authentication
  const { user } = await requireAuthSession(event);

  // Panic mode: name and description are ciphertext, and the description
  // carries what restore needs (size, category). Overwriting them loses it.
  const [panic] = await db.select().from(panicState).limit(1);
  if (panic?.isEncrypted) {
    throw createError({ statusCode: 503, message: 'Torrents cannot be edited while the site is locked' });
  }

  const hash = getRouterParam(event, 'hash');

  if (!hash) {
    throw createError({
      statusCode: 400,
      message: 'Missing info hash',
    });
  }

  const infoHash = hash.toLowerCase();

  // Get the torrent
  const existing = await db.query.torrents.findFirst({
    where: eq(torrents.infoHash, infoHash),
  });

  if (!existing) {
    throw createError({
      statusCode: 404,
      message: 'Torrent not found',
    });
  }

  // Check permissions: owner, moderator, or admin
  const isOwner = existing.uploaderId === user.id;
  const canEdit = isOwner || user.isAdmin || user.isModerator;

  if (!canEdit) {
    throw createError({
      statusCode: 403,
      message: 'You do not have permission to edit this torrent',
    });
  }

  // Read body
  const parsedBody = patchSchema.safeParse(await readBody(event));
  if (!parsedBody.success) {
    throw createError({ statusCode: 400, message: 'Invalid request body' });
  }
  const { description, categoryId, name, downloadRoleIds } = parsedBody.data;
  const media = parseMediaIds(parsedBody.data);
  if (media.invalid.length > 0) {
    throw createError({
      statusCode: 400,
      message: `Invalid ${media.invalid.join(', ')}`,
    });
  }

  // Validate categoryId if provided
  if (categoryId !== undefined && categoryId !== null && categoryId !== '') {
    const categoryExists = await db.query.categories.findFirst({
      where: eq(categories.id, categoryId),
    });

    if (!categoryExists) {
      throw createError({
        statusCode: 400,
        message: 'Invalid category',
      });
    }
  }

  // Build update object
  const updateData: {
    name?: string;
    description?: string | null;
    categoryId?: string | null;
    imdbId?: string | null;
    tmdbId?: number | null;
    tvdbId?: number | null;
    downloadRoleIds?: string[];
  } = { ...media.ids };

  if (name !== undefined) {
    updateData.name = name;
  }

  if (description !== undefined) {
    updateData.description = description || null;
  }

  if (categoryId !== undefined) {
    updateData.categoryId = categoryId || null;
  }

  // Update the torrent. Under the panic lock (shared: edits do not wait for
  // each other): an encryption in progress finishes first, and its result is
  // then seen here, instead of this write landing on top of its ciphertext
  if (Object.keys(updateData).length > 0 || downloadRoleIds !== undefined) {
    // The owner when the change is written, for the admin log
    const uploaderId = await db.transaction(async (tx) => {
      await tx.execute(sql`select pg_advisory_xact_lock_shared(${PANIC_LOCK_ID})`);
      const [state] = await tx.select().from(panicState).limit(1);
      if (state?.isEncrypted) {
        throw createError({ statusCode: 503, message: 'Torrents cannot be edited while the site is locked' });
      }
      if (downloadRoleIds !== undefined) {
        await lockRoleRules(tx);
        updateData.downloadRoleIds = await validateDownloadRoleIds(tx, downloadRoleIds);
      }
      const [written] = await tx.update(torrents).set(updateData)
        .where(and(eq(torrents.infoHash, infoHash), ownedOrStaff(user))).returning({ uploaderId: torrents.uploaderId });
      if (!written) throw torrentChanged();
      return written.uploaderId;
    });

    if (uploaderId !== user.id) {
      await logAdminAction(event, user, {
        action: 'torrent.edit',
        targetType: 'torrent',
        targetId: infoHash,
        summary: `Edited torrent "${existing.name}"`,
        metadata: { uploaderId, fields: Object.keys(updateData) },
      });
    }
  }

  // Fetch updated torrent
  const updated = await db.query.torrents.findFirst({
    where: eq(torrents.infoHash, infoHash),
    with: {
      category: true,
    },
  });

  return {
    success: true,
    message: 'Torrent updated',
    data: {
      infoHash: updated!.infoHash,
      name: updated!.name,
      description: updated!.description,
      categoryId: updated!.categoryId,
      category: updated!.category,
      imdbId: updated!.imdbId,
      tmdbId: updated!.tmdbId,
      tvdbId: updated!.tvdbId,
      downloadRoleIds: updated!.downloadRoleIds,
    },
  };
});
