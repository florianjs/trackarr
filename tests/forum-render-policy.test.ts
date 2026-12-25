import { readFile } from 'node:fs/promises';
import { Marked } from 'marked';
import { describe, expect, it } from 'vitest';
import { escapeHtml, forumUsesBbcode } from '../shared/utils/bbcode';

const read = (path: string) => readFile(new URL('../' + path, import.meta.url), 'utf8');
const forumMarkdown = new Marked({
  breaks: true,
  renderer: {
    html: ({ text }) => escapeHtml(text),
  },
});

describe('forum rendering policy', () => {
  it('escapes raw HTML tokens without changing code or Markdown autolinks', () => {
    const render = (source: string) => forumMarkdown.parse(source, { async: false });

    expect(render('<img\nsrc="https://tracker.example/p.png">')).toContain(
      '&lt;img\nsrc=&quot;https://tracker.example/p.png&quot;&gt;'
    );
    expect(render('<!-- hidden --><b>format</b>')).toContain(
      '&lt;!-- hidden --&gt;&lt;b&gt;format&lt;/b&gt;'
    );
    expect(render('<https://tracker.example/torrents/1>')).toContain(
      'https://tracker.example/torrents/1'
    );
    const code = String.fromCharCode(96) + '<b>code</b>' + String.fromCharCode(96);
    expect(render(code)).toContain('&lt;b&gt;code&lt;/b&gt;');
  });

  it('keeps the lines of posts written before Markdown', async () => {
    expect(forumMarkdown.parse('one\ntwo', { async: false })).toBe('<p>one<br>two</p>\n');
    expect(await read('app/utils/markdown.ts')).toContain('breaks: true');
  });

  it('finds BBCode outside Markdown code only', () => {
    for (const text of ['[b]x[/b]', 'one\n[hr]\ntwo', '`a` then [i]x[/i]', '```\ncode\n```\n[b]x[/b]']) {
      expect(forumUsesBbcode(text), text).toBe(true);
    }
    for (const text of ['# Title', 'write `[b]x[/b]`', '```\n[b]x[/b]\n[hr]\n```', '~~~\n[b]x[/b]', 'the [hr] tag']) {
      expect(forumUsesBbcode(text), text).toBe(false);
    }
    const start = performance.now();
    forumUsesBbcode('```\n`'.repeat(10_000));
    forumUsesBbcode('`'.repeat(50_000));
    expect(performance.now() - start).toBeLessThan(500);
  });

  it('keeps the forum strict until the administrator policy arrives', async () => {
    const [topic, policy] = await Promise.all([
      read('app/pages/forum/topic/[id].vue'),
      read('app/composables/useForumDescriptionPolicy.ts'),
    ]);

    expect(topic).toContain('renderForumDescription(post.content, forumDescriptionPolicy)');
    expect(policy).toContain("externalLinkMode: 'block'");
    expect(policy).toContain('trustedHosts: []');
    expect(policy).toContain('data.value ?? LOADING_FORUM_POLICY');
  });

  it('uses the HTML-token renderer in the forum implementation', async () => {
    const markdown = await read('app/utils/markdown.ts');

    expect(markdown).toContain('const forumMarkdown = new Marked');
    expect(markdown).toContain('html: ({ text }) => escapeHtml(text)');
    expect(markdown).toContain('orPlainText(source, (text) => forumMarkdown.parse(capSpaces(text), { async: false }))');
  });
});
