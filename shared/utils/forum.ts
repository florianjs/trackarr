import { z } from 'zod';

/**
 * Forum listings and deletion rules, shared by the API and the pages.
 * A topic or a category is read by pages: one request never returns every
 * post, and listings carry a short excerpt of a post instead of its text.
 */

export const FORUM_PAGE_SIZE = 50;
export const FORUM_MAX_PAGE_SIZE = 100;

/** ?page=&limit= of a paginated forum listing */
export const forumPageSchema = z.object({
  page: z.coerce.number().int().min(1).max(1_000_000).default(1),
  limit: z.coerce.number().int().min(1).max(FORUM_MAX_PAGE_SIZE).default(FORUM_PAGE_SIZE),
});

export interface Pagination {
  page: number;
  limit: number;
  total: number;
  pages: number;
}

/** Always at least one page, so an empty listing is "page 1 / 1" */
export function paginationOf(page: number, limit: number, total: number): Pagination {
  return { page, limit, total, pages: Math.max(1, Math.ceil(total / limit)) };
}

/** Page showing the last item once `added` more exist (after posting a reply) */
export function lastPage(total: number, limit: number, added = 0): number {
  return Math.max(1, Math.ceil((total + added) / limit));
}

export const EXCERPT_LENGTH = 200;
/** Characters of a post read from the database to build its excerpt */
export const EXCERPT_SOURCE_LENGTH = 1000;

/**
 * One line of at most `max` characters from the start of a post: whitespace
 * collapsed, an ellipsis when something was cut
 */
export function postExcerpt(content: string | null | undefined, max = EXCERPT_LENGTH): string {
  const line = (content ?? '').replace(/\s+/g, ' ').trim();
  // By code point: never half of an emoji
  const chars = Array.from(line);
  if (chars.length <= max) return line;
  return `${chars.slice(0, max).join('').trimEnd()}…`;
}

export interface ForumActor {
  id: string;
  isAdmin?: boolean;
  isModerator?: boolean;
}

/**
 * Who may delete a post (or a topic, through its first post). Staff always;
 * authors only their own and never in a locked topic: locking freezes the
 * discussion as it stands, including for those who wrote it.
 */
export function canDeleteForumContent(
  actor: ForumActor | null | undefined,
  content: { authorId: string | null },
  options: { locked?: boolean } = {}
): boolean {
  if (!actor) return false;
  if (actor.isAdmin || actor.isModerator) return true;
  return content.authorId === actor.id && !options.locked;
}
