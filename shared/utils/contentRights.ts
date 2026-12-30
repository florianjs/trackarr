/**
 * Who may edit user content (forum posts and topics, torrent comments).
 * Staff edit everything; authors edit their own text unless the topic is
 * locked. Moving a topic to another category is staff only.
 */
export interface ContentActor {
  id: string;
  roleId?: string | null;
  isAdmin?: boolean;
  isModerator?: boolean;
}

export function isStaffActor(actor: ContentActor | null | undefined): boolean {
  return !!actor && (!!actor.isAdmin || !!actor.isModerator);
}

/** Pending uploads belong to the uploader and staff. A federated proposal
 * has no uploader. Nobody can download a withdrawn listing. */
export function canAccessTorrent(actor: ContentActor, torrent: {
  isActive: boolean;
  isApproved: boolean;
  uploaderId: string | null;
}): boolean {
  return torrent.isActive && (torrent.isApproved || actor.id === torrent.uploaderId || isStaffActor(actor));
}

/** Per-torrent download restriction: an empty role list allows everyone who
 * can access the torrent. Staff and the uploader always keep access. */
export function canDownloadTorrent(actor: ContentActor, torrent: {
  uploaderId: string | null;
  downloadRoleIds?: string[] | null;
}): boolean {
  if (isStaffActor(actor) || torrent.uploaderId === actor.id) return true;
  const roles = torrent.downloadRoleIds ?? [];
  return roles.length === 0 || (!!actor.roleId && roles.includes(actor.roleId));
}

export function canEditContent(
  actor: ContentActor | null | undefined,
  content: { authorId: string | null },
  options: { locked?: boolean } = {}
): boolean {
  if (!actor) return false;
  if (isStaffActor(actor)) return true;
  return content.authorId === actor.id && !options.locked;
}

export function canMoveTopic(actor: ContentActor | null | undefined): boolean {
  return isStaffActor(actor);
}
