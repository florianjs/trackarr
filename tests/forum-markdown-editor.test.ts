import { readFile } from 'node:fs/promises';
import { describe, expect, it } from 'vitest';

const read = (path: string) => readFile(new URL('../' + path, import.meta.url), 'utf8');

describe('forum Markdown editor', () => {
  it('uses the shared description editor for topics, replies and post edits', async () => {
    const [newTopic, topic] = await Promise.all([
      read('app/pages/forum/new-topic.vue'),
      read('app/pages/forum/topic/[id].vue'),
    ]);

    expect(newTopic).toContain('<DescriptionEditor');
    expect(topic.match(/<DescriptionEditor/g)).toHaveLength(2);
    expect(topic).toContain('renderForumDescription(post.content, forumDescriptionPolicy)');
  });

  it('keeps the existing Markdown and BBCode editor with a parameterized forum surface', async () => {
    const editor = await read('app/components/DescriptionEditor.vue');

    expect(editor).toContain('const SYNTAXES: { value: DescriptionSyntax; label: string }[]');
    expect(editor).toContain('props.forumPreview ? useForumDescriptionPolicy() : useDescriptionPolicy()');
    expect(editor).toContain('props.forumPreview ? renderForumDescription : renderDescription');
    expect(editor).toContain('label?: string');
    expect(editor).toContain('placeholder?: string');
    expect(editor).toContain('maxlength?: number');
    expect(editor).toContain('if (edit.text.length > maxlength.value) return;');
  });

  it('styles reading hierarchy, nested lists, responsive tables and code blocks', async () => {
    const topic = await read('app/pages/forum/topic/[id].vue');
    const prose = await read('app/assets/css/forum-markdown.css');

    for (const selector of [
      '.forum-prose h1',
      '.forum-prose ul ul',
      '.forum-prose table',
      '.forum-prose pre code',
      '@media (max-width: 520px)',
    ]) {
      expect(prose).toContain(selector);
    }
    expect(topic).toContain('class="forum-prose flex-1"');
  });
});
