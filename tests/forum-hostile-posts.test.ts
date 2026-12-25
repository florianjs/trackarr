import { Marked } from 'marked';
import { expect, it } from 'vitest';
import { bbcodeToHtml, capSpaces, escapeHtml, forumUsesBbcode, orPlainText } from '../shared/utils/bbcode';

// A post is rendered by every reader: none may freeze or crash the page.
const LIMIT = 50_000;
const markdown = new Marked({ breaks: true, renderer: { html: ({ text }) => escapeHtml(text) } });
const fill = (part: string) => part.repeat(Math.floor(LIMIT / part.length));
const posts = [
  ...['>', '> ', '[', '[a](', '![a](', '*a ', '**a*', '_a_', '***', '`a``', '~~a', '<a ', '<!--', '<![CDATA[', '- ', '1. ',
    '|a|\n|-|\n', '[a]: b\n', '&a;', 'http://a.', 'a@', '\t', '#', 'a\n=', '\\', '[b]', '[url=', '```\n'].map(fill),
  Array.from({ length: 300 }, (_, depth) => ' '.repeat(depth) + '- a').join('\n'),
  `${'|a'.repeat(5000)}\n${'|-'.repeat(5000)}\n${'|b'.repeat(5000)}`,
  `a${' '.repeat(LIMIT - 2)}b`,
  fill(`a${' '.repeat(99)}`),
  '[quote]'.repeat(3300) + '[/quote]'.repeat(3300),
  '[list][*]'.repeat(2900) + '[/list]'.repeat(2900),
];

it('shows a text the parser cannot handle as written', () => {
  const post = '>'.repeat(LIMIT);
  expect(() => markdown.parse(post, { async: false })).toThrow(RangeError);
  const shown = orPlainText(`${post}\n<b>`, (text) => markdown.parse(text, { async: false }));
  expect(shown).toBe(`<p>${'&gt;'.repeat(LIMIT)}<br>&lt;b&gt;</p>`);
});

it('renders the worst posts quickly', () => {
  for (const post of posts) {
    const start = performance.now();
    if (forumUsesBbcode(post)) bbcodeToHtml(post);
    else orPlainText(post, (text) => markdown.parse(capSpaces(text), { async: false }));
    expect(performance.now() - start, post.slice(0, 20)).toBeLessThan(2000);
  }
});
