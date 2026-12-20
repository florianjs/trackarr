import { describe, it, expect } from 'vitest';
import { marked } from 'marked';
import {
  DESCRIPTION_EMOJIS,
  applyToolbarAction,
  insertAtCursor,
  wrapFor,
  type ToolbarAction,
  type ToolbarPlaceholders,
} from '../app/utils/descriptionToolbar';
import { bbcodeToHtml, looksLikeBbcode } from '../shared/utils/bbcode';
import { DESCRIPTION_TAGS, filterStyle } from '../shared/utils/descriptionPolicy';

const labels: ToolbarPlaceholders = {
  bold: 'bold text',
  italic: 'italic text',
  underline: 'underlined text',
  strike: 'struck text',
  link: 'link text',
  image: 'alt text',
  list: 'list item',
  quote: 'quote',
  code: 'code',
  spoiler: 'hidden text',
  text: 'text',
};

const ACTIONS: ToolbarAction[] = [
  'bold', 'italic', 'underline', 'strike', 'link', 'image', 'list', 'quote', 'code', 'spoiler',
  'alignLeft', 'alignCenter', 'alignRight', 'alignJustify', 'hr',
];

/** Click `action` on an empty description */
const click = (action: ToolbarAction, syntax: 'markdown' | 'bbcode', value?: string | number) =>
  applyToolbarAction('', 0, 0, action, syntax, labels, value).text;

describe('applyToolbarAction', () => {
  it('wraps the selection and keeps it selected', () => {
    const edit = applyToolbarAction('a release note', 2, 9, 'bold', 'markdown', labels);
    expect(edit.text).toBe('a **release** note');
    expect(edit.text.slice(edit.selectionStart, edit.selectionEnd)).toBe('release');
  });

  it('inserts a sample text when nothing is selected, and selects it', () => {
    const edit = applyToolbarAction('note: ', 6, 6, 'underline', 'bbcode', labels);
    expect(edit.text).toBe('note: [u]underlined text[/u]');
    expect(edit.text.slice(edit.selectionStart, edit.selectionEnd)).toBe('underlined text');
  });

  it('puts the caret after a rule, which wraps nothing', () => {
    const edit = applyToolbarAction('above', 5, 5, 'hr', 'bbcode', labels);
    expect(edit.text).toBe('above\n[hr]\n');
    expect(edit.selectionStart).toBe(edit.text.length);
    expect(edit.selectionEnd).toBe(edit.text.length);
  });

  it('leaves the text alone for a colour or a size it does not know', () => {
    for (const [action, value] of [['color', 'red; position:fixed'], ['color', undefined], ['size', 9], ['size', 0]] as const) {
      expect(applyToolbarAction('text', 0, 4, action, 'bbcode', labels, value)).toEqual({
        text: 'text',
        selectionStart: 0,
        selectionEnd: 4,
      });
    }
  });

  it('knows every button in both syntaxes', () => {
    for (const syntax of ['markdown', 'bbcode'] as const) {
      for (const action of ACTIONS) expect(wrapFor(action, syntax, labels)).not.toBeNull();
    }
  });
});

describe('what the BBCode buttons insert', () => {
  it('is recognised as BBCode, so the description is rendered as such', () => {
    for (const action of ACTIONS.filter((a) => a !== 'hr')) {
      expect(looksLikeBbcode(click(action, 'bbcode')), action).toBe(true);
    }
  });

  it('renders the four alignments', () => {
    for (const [action, side] of [
      ['alignLeft', 'left'],
      ['alignCenter', 'center'],
      ['alignRight', 'right'],
      ['alignJustify', 'justify'],
    ] as const) {
      expect(bbcodeToHtml(click(action, 'bbcode'))).toBe(`<div style="text-align:${side}">text</div>`);
    }
  });

  it('renders marks, spoiler, colour and size', () => {
    expect(bbcodeToHtml(click('underline', 'bbcode'))).toBe('<u>underlined text</u>');
    expect(bbcodeToHtml(click('strike', 'bbcode'))).toBe('<s>struck text</s>');
    expect(bbcodeToHtml(click('spoiler', 'bbcode'))).toBe('<details><summary>Spoiler</summary>hidden text</details>');
    expect(bbcodeToHtml(click('color', 'bbcode', '#ff8800'))).toBe('<span style="color:#ff8800">text</span>');
    expect(bbcodeToHtml(click('size', 'bbcode', 5))).toBe('<span style="font-size:1.375em">text</span>');
    expect(bbcodeToHtml(click('list', 'bbcode'))).toBe('<ul><li>list item</li></ul>');
  });
});

describe('what the Markdown buttons insert', () => {
  const html = (source: string) => marked.parse(source, { async: false });

  it('is not taken for BBCode', () => {
    for (const action of ACTIONS) expect(looksLikeBbcode(click(action, 'markdown')), action).toBe(false);
    expect(looksLikeBbcode(click('color', 'markdown', '#ff8800'))).toBe(false);
  });

  it('aligns a block and still renders the Markdown inside it', () => {
    const edit = applyToolbarAction('**big** news', 0, 12, 'alignCenter', 'markdown', labels);
    const out = html(edit.text);
    expect(out).toContain('<div style="text-align:center">');
    expect(out).toContain('<strong>big</strong> news');
    expect(out).toContain('</div>');
  });

  it('uses only tags and styles the sanitizer keeps', () => {
    const inserted = [
      ...ACTIONS.map((action) => click(action, 'markdown')),
      click('color', 'markdown', '#ff8800'),
      click('size', 'markdown', 7),
    ].join('\n');
    for (const [, tag] of inserted.matchAll(/<([a-z]+)[ >]/g)) expect(DESCRIPTION_TAGS, tag).toContain(tag);
    for (const [, style] of inserted.matchAll(/style="([^"]*)"/g)) expect(filterStyle(style!)).toBe(style);
  });

  it('renders underline, strike and spoiler', () => {
    expect(html(click('underline', 'markdown'))).toContain('<u>underlined text</u>');
    expect(html(click('strike', 'markdown'))).toContain('<del>struck text</del>');
    const spoiler = html(click('spoiler', 'markdown'));
    expect(spoiler).toContain('<details><summary>Spoiler</summary>');
    expect(spoiler).toContain('<p>hidden text</p>');
  });
});

describe('insertAtCursor', () => {
  it('replaces the selection and leaves the caret after the emoji', () => {
    const edit = insertAtCursor('good XX release', 5, 7, '🔥');
    expect(edit.text).toBe('good 🔥 release');
    expect(edit.selectionStart).toBe(5 + '🔥'.length);
    expect(edit.selectionEnd).toBe(edit.selectionStart);
  });

  it('offers each emoji once', () => {
    expect(new Set(DESCRIPTION_EMOJIS).size).toBe(DESCRIPTION_EMOJIS.length);
  });
});

describe('BBCode alignment', () => {
  it('renders [justify], and a description using only [left] or [right] is BBCode', () => {
    expect(bbcodeToHtml('[justify]a[/justify]')).toBe('<div style="text-align:justify">a</div>');
    expect(looksLikeBbcode('[right]a[/right]')).toBe(true);
    expect(looksLikeBbcode('[left]a[/left]')).toBe(true);
    expect(looksLikeBbcode('see [left] and [right] below')).toBe(false);
  });
});
