import { BBCODE_SIZES } from '../../shared/utils/bbcode';

/**
 * What the buttons of the description editor insert. A description is
 * written in Markdown or in BBCode (shared/utils/bbcode.ts), never both: the
 * same button gives the tag of the syntax in use. Markdown has no alignment,
 * underline, colour or spoiler, so those use the few HTML tags the sanitizer
 * keeps (shared/utils/descriptionPolicy.ts).
 */
export type DescriptionSyntax = 'markdown' | 'bbcode';

export type ToolbarAction =
  | 'bold'
  | 'italic'
  | 'underline'
  | 'strike'
  | 'link'
  | 'image'
  | 'list'
  | 'quote'
  | 'code'
  | 'spoiler'
  | 'alignLeft'
  | 'alignCenter'
  | 'alignRight'
  | 'alignJustify'
  | 'hr'
  | 'color'
  | 'size';

/** Sample text selected after a click with nothing selected */
export type ToolbarPlaceholders = Record<
  'bold' | 'italic' | 'underline' | 'strike' | 'link' | 'image' | 'list' | 'quote' | 'code' | 'spoiler' | 'text',
  string
>;

export interface Edit {
  text: string;
  selectionStart: number;
  selectionEnd: number;
}

interface Wrap {
  before: string;
  after: string;
  /** Empty: nothing to wrap (a rule), the caret goes after it */
  placeholder: string;
}

const ALIGNMENTS = { alignLeft: 'left', alignCenter: 'center', alignRight: 'right', alignJustify: 'justify' } as const;

const COLOR = /^#[0-9a-f]{6}$/i;

/** `value`: the colour (#rrggbb) or the size (1 to 7) of those two actions */
export function wrapFor(
  action: ToolbarAction,
  syntax: DescriptionSyntax,
  labels: ToolbarPlaceholders,
  value?: string | number
): Wrap | null {
  const bb = syntax === 'bbcode';
  switch (action) {
    case 'bold':
      return bb ? pair('[b]', '[/b]', labels.bold) : pair('**', '**', labels.bold);
    case 'italic':
      return bb ? pair('[i]', '[/i]', labels.italic) : pair('*', '*', labels.italic);
    case 'underline':
      return bb ? pair('[u]', '[/u]', labels.underline) : pair('<u>', '</u>', labels.underline);
    case 'strike':
      return bb ? pair('[s]', '[/s]', labels.strike) : pair('~~', '~~', labels.strike);
    case 'link':
      return bb ? pair('[url=https://]', '[/url]', labels.link) : pair('[', '](url)', labels.link);
    case 'image':
      return bb ? pair('[img]', '[/img]', 'https://') : pair('![', '](url)', labels.image);
    case 'list':
      return bb ? pair('\n[list]\n[*]', '\n[/list]\n', labels.list) : pair('\n- ', '', labels.list);
    case 'quote':
      return bb ? pair('\n[quote]', '[/quote]\n', labels.quote) : pair('\n> ', '', labels.quote);
    case 'code':
      return bb ? pair('[code]', '[/code]', labels.code) : pair('`', '`', labels.code);
    case 'spoiler':
      return bb
        ? pair('\n[spoiler]', '[/spoiler]\n', labels.spoiler)
        : pair('\n<details><summary>Spoiler</summary>\n\n', '\n\n</details>\n', labels.spoiler);
    case 'alignLeft':
    case 'alignCenter':
    case 'alignRight':
    case 'alignJustify': {
      const side = ALIGNMENTS[action];
      // Blank lines: Markdown inside the block is still rendered
      return bb
        ? pair(`\n[${side}]`, `[/${side}]\n`, labels.text)
        : pair(`\n<div style="text-align:${side}">\n\n`, '\n\n</div>\n', labels.text);
    }
    case 'hr':
      return bb ? pair('\n[hr]\n', '', '') : pair('\n\n---\n\n', '', '');
    case 'color': {
      if (typeof value !== 'string' || !COLOR.test(value)) return null;
      return bb
        ? pair(`[color=${value}]`, '[/color]', labels.text)
        : pair(`<span style="color:${value}">`, '</span>', labels.text);
    }
    case 'size': {
      const size = BBCODE_SIZES[Number(value) - 1];
      if (!size) return null;
      return bb
        ? pair(`[size=${Number(value)}]`, '[/size]', labels.text)
        : pair(`<span style="font-size:${size}">`, '</span>', labels.text);
    }
  }
}

function pair(before: string, after: string, placeholder: string): Wrap {
  return { before, after, placeholder };
}

/**
 * Wrap the selection (or a sample text) in the tags of `action`, and select
 * what was wrapped so typing replaces the sample.
 */
export function applyToolbarAction(
  text: string,
  start: number,
  end: number,
  action: ToolbarAction,
  syntax: DescriptionSyntax,
  labels: ToolbarPlaceholders,
  value?: string | number
): Edit {
  const wrap = wrapFor(action, syntax, labels, value);
  if (!wrap) return { text, selectionStart: start, selectionEnd: end };

  const content = text.slice(start, end) || wrap.placeholder;
  const selectionStart = start + wrap.before.length;
  return {
    text: text.slice(0, start) + wrap.before + content + wrap.after + text.slice(end),
    selectionStart,
    selectionEnd: selectionStart + content.length,
  };
}

/** Put `inserted` (an emoji) in place of the selection, caret after it */
export function insertAtCursor(text: string, start: number, end: number, inserted: string): Edit {
  const caret = start + inserted.length;
  return { text: text.slice(0, start) + inserted + text.slice(end), selectionStart: caret, selectionEnd: caret };
}

/** A short set, enough for a release note: no picker library to load */
export const DESCRIPTION_EMOJIS = [
  '😀', '😁', '😂', '🤣', '😊', '😍', '😎', '🤩', '🤔', '😴', '😢', '😭', '😡', '🤯', '🥳', '😇',
  '👍', '👎', '👏', '🙏', '💪', '👀', '🤝', '✌️', '❤️', '💔', '🔥', '⭐', '✨', '🎉', '💯', '🏆',
  '✅', '❌', '⚠️', '❓', '❗', '🚫', '🔒', '🔑', '🎬', '📺', '🎵', '🎮', '📚', '📷', '💾', '📦',
  '⬆️', '⬇️', '🔁', '🕒', '📌', '📎', '🔗', '🧩', '🌍', '🌙', '☀️', '⚡', '🍿', '☕', '🎧', '🚀',
];
