import { describe, expect, it } from 'vitest';
import { QUOTE_LENGTH, quoteOf, replyToSchema } from '../shared/utils/replies';
import { forumPostSchema, torrentCommentSchema } from '../server/utils/schemas';

const row = { id: 'a', userId: 'u', username: 'ana', text: 'hello' };

describe('quote of the message a reply answers', () => {
  it('is one short line', () => {
    expect(quoteOf({ ...row, text: 'first\n\nsecond' }).excerpt).toBe('first second');
    expect([...quoteOf({ ...row, text: '😀'.repeat(500) }).excerpt!].length).toBeLessThanOrEqual(QUOTE_LENGTH + 1);
  });
  it('tells a deleted original from an empty one', () => {
    expect(quoteOf({ ...row, text: null }).excerpt).toBeNull();
    expect(quoteOf({ ...row, text: '' }).excerpt).toBe('');
  });
  it('carries the page only when the list has pages', () => {
    expect(quoteOf(row)).toEqual({ id: 'a', author: { id: 'u', username: 'ana' }, excerpt: 'hello' });
    expect(quoteOf({ ...row, page: 3 }).page).toBe(3);
  });
});

describe('replyTo in requests', () => {
  it('is optional: older clients keep posting', () => {
    expect(torrentCommentSchema.parse({ content: 'hi' }).replyTo).toBeUndefined();
    expect(forumPostSchema.safeParse({ content: 'hi', topicId: crypto.randomUUID(), replyTo: null }).success).toBe(true);
  });
  it('refuses anything but a short id', () => {
    for (const value of ['', 'x'.repeat(65), 3, ['a'], { id: 'a' }]) expect(replyToSchema.safeParse(value).success).toBe(false);
  });
});
