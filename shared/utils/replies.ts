import { z } from 'zod';
import { postExcerpt } from './forum';

/** Id of the message a new one answers */
export const replyToSchema = z.string().min(1).max(64).nullish();

export const QUOTE_LENGTH = 140;

/** What a reply shows of the message it answers */
export interface Quote {
  id: string;
  author: { id: string; username: string };
  /** One line of the original, null once it was deleted */
  excerpt: string | null;
  /** Page of the list holding the original, when the list has pages */
  page?: number;
}

export function quoteOf(row: { id: string; userId: string; username: string; text: string | null; page?: number }): Quote {
  return {
    id: row.id,
    author: { id: row.userId, username: row.username },
    excerpt: row.text === null ? null : postExcerpt(row.text, QUOTE_LENGTH),
    ...(row.page && { page: row.page }),
  };
}
