import { describe, it, expect } from 'vitest';
import {
  EXCERPT_LENGTH,
  FORUM_MAX_PAGE_SIZE,
  FORUM_PAGE_SIZE,
  canDeleteForumContent,
  forumPageSchema,
  lastPage,
  paginationOf,
  postExcerpt,
} from '../shared/utils/forum';

describe('forum pages', () => {
  it('defaults to the first page of 50', () => {
    expect(forumPageSchema.parse({})).toEqual({ page: 1, limit: FORUM_PAGE_SIZE });
    expect(FORUM_PAGE_SIZE).toBe(50);
  });

  it('reads query strings', () => {
    expect(forumPageSchema.parse({ page: '3', limit: '20' })).toEqual({ page: 3, limit: 20 });
  });

  it('refuses a page size that would return a whole topic', () => {
    expect(forumPageSchema.safeParse({ limit: String(FORUM_MAX_PAGE_SIZE) }).success).toBe(true);
    expect(forumPageSchema.safeParse({ limit: String(FORUM_MAX_PAGE_SIZE + 1) }).success).toBe(false);
    expect(forumPageSchema.safeParse({ limit: '0' }).success).toBe(false);
    expect(forumPageSchema.safeParse({ page: '0' }).success).toBe(false);
    expect(forumPageSchema.safeParse({ page: '1.5' }).success).toBe(false);
    expect(forumPageSchema.safeParse({ page: 'abc' }).success).toBe(false);
  });

  it('counts pages, one at least', () => {
    expect(paginationOf(1, 50, 0)).toEqual({ page: 1, limit: 50, total: 0, pages: 1 });
    expect(paginationOf(1, 50, 50).pages).toBe(1);
    expect(paginationOf(2, 50, 51)).toEqual({ page: 2, limit: 50, total: 51, pages: 2 });
  });

  it('finds the page a new reply lands on', () => {
    expect(lastPage(0, 50)).toBe(1);
    expect(lastPage(49, 50, 1)).toBe(1);
    // The 51st post opens a second page
    expect(lastPage(50, 50, 1)).toBe(2);
  });
});

describe('postExcerpt', () => {
  it('keeps a short post as one line', () => {
    expect(postExcerpt('  Hello\n\n  world\t! ')).toBe('Hello world !');
    expect(postExcerpt('')).toBe('');
    expect(postExcerpt(null)).toBe('');
  });

  it('cuts a long post and says so', () => {
    const excerpt = postExcerpt('a'.repeat(50_000));
    expect(excerpt).toBe(`${'a'.repeat(EXCERPT_LENGTH)}…`);
  });

  it('leaves a post of exactly the limit alone', () => {
    const text = 'b'.repeat(EXCERPT_LENGTH);
    expect(postExcerpt(text)).toBe(text);
  });

  it('never cuts an emoji in half', () => {
    const excerpt = postExcerpt('😀'.repeat(300), 10);
    expect(excerpt).toBe(`${'😀'.repeat(10)}…`);
  });
});

describe('canDeleteForumContent', () => {
  const author = { id: 'a', isAdmin: false, isModerator: false };
  const other = { id: 'b', isAdmin: false, isModerator: false };
  const mod = { id: 'm', isAdmin: false, isModerator: true };
  const admin = { id: 'x', isAdmin: true, isModerator: false };
  const post = { authorId: 'a' };

  it('lets authors delete their own post in an open topic', () => {
    expect(canDeleteForumContent(author, post)).toBe(true);
    expect(canDeleteForumContent(author, post, { locked: false })).toBe(true);
    expect(canDeleteForumContent(other, post)).toBe(false);
    expect(canDeleteForumContent(null, post)).toBe(false);
  });

  it('freezes a locked topic for its authors, not for staff', () => {
    expect(canDeleteForumContent(author, post, { locked: true })).toBe(false);
    expect(canDeleteForumContent(mod, post, { locked: true })).toBe(true);
    expect(canDeleteForumContent(admin, post, { locked: true })).toBe(true);
  });
});
