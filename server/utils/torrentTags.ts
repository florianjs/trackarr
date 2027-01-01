import { eq, inArray } from 'drizzle-orm';
import { z } from 'zod';
import { MAX_UPLOAD_TAGS } from '../../shared/utils/release/uploadLimits';
import { tags, torrentTags } from '../db/schema';
import type { Tx } from './bonus';

// Older installations have built-in ids such as "tag-1080p" alongside UUIDs.
export const torrentTagIdsSchema = z.array(z.string().max(100).regex(/^[\w-]+$/)).max(MAX_UPLOAD_TAGS);

/** The caller holds the torrent row lock and has checked the current owner. */
export async function replaceTorrentTags(tx: Tx, torrentId: string, ids: string[]) {
  const tagIds = [...new Set(ids)];
  if (tagIds.length) {
    const known = await tx.select({ id: tags.id }).from(tags).where(inArray(tags.id, tagIds)).for('share');
    if (known.length !== tagIds.length) {
      throw createError({ statusCode: 409, message: 'A tag is no longer available', data: { code: 'TAG_UNAVAILABLE' } });
    }
  }
  await tx.delete(torrentTags).where(eq(torrentTags.torrentId, torrentId));
  if (tagIds.length) await tx.insert(torrentTags).values(tagIds.map(tagId => ({ torrentId, tagId })));
}
