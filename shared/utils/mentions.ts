/** "@name" in a shout, a comment or a private message */

/** More names than this in one message: the rest are plain text */
export const MAX_MENTIONS = 5;
/** Staff only, in the shoutbox: everyone who can read the channel */
export const MENTION_ALL = 'all';

// Not inside an e-mail address, a link or another word
const MENTION_RE = /(?<![\w@/.:=-])@([a-zA-Z0-9_-]{3,20})(?![\w@-])/g;

/** The names mentioned in a text: lowercase, each one once */
export function mentionedNames(text: string): string[] {
  return [...new Set([...text.matchAll(MENTION_RE)].map((match) => match[1]!.toLowerCase()))];
}

export type MentionPart = { text: string; name?: string };

/** Split a text around its mentions, to show them as links */
export function splitMentions(text: string): MentionPart[] {
  const parts: MentionPart[] = [];
  let end = 0;
  for (const match of text.matchAll(MENTION_RE)) {
    if (match.index > end) parts.push({ text: text.slice(end, match.index) });
    parts.push({ text: match[0], name: match[1] });
    end = match.index + match[0].length;
  }
  if (end < text.length) parts.push({ text: text.slice(end) });
  return parts;
}

/** The name being typed just before the caret, or null */
export function mentionAt(text: string, caret: number): { start: number; query: string } | null {
  const match = /(?<![\w@/.:=-])@([a-zA-Z0-9_-]{2,20})$/.exec(text.slice(0, caret));
  return match && { start: match.index, query: match[1]! };
}
