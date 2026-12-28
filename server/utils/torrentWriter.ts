import { eq } from 'drizzle-orm';
import { schema } from '../db';

export interface TorrentWriter {
  id: string;
  isAdmin?: boolean;
  isModerator?: boolean;
}

/** A torrent found by a permission check, with the member it was checked for */
export interface EditableTorrent {
  id: string;
  editor: TorrentWriter;
}

/**
 * Condition for the write itself: a member may have lost the torrent to a
 * transfer since the permission check. Staff can write to any torrent.
 */
export function ownedOrStaff(user: TorrentWriter) {
  return user.isAdmin || user.isModerator ? undefined : eq(schema.torrents.uploaderId, user.id);
}

/** The write found nothing: deleted or transferred since the permission check */
export function torrentChanged() {
  return createError({ statusCode: 409, message: 'This torrent was deleted or changed owner in the meantime' });
}
