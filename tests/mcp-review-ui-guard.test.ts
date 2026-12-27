import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { describe, expect, it, vi } from 'vitest';
import { forumCategoryUpdateValues } from '../shared/utils/mcpForum';

describe('MCP review fixes', () => {
  it('preserves an unsaved draft on the other MCP panel after a save', async () => {
    const panel = await readFile(new URL('../app/components/admin/Mcp.vue', import.meta.url), 'utf8');
    expect(panel).toContain("let savedPanel: 'config' | 'limits' | null = null");
    expect(panel).toContain('if (savedPanel) {');
    expect(panel).toContain('savedPanel = panel;');
  });

  it('delegates a topic move only with the moderation scope', async () => {
    const topicId = '00000000-0000-4000-8000-000000000001';
    const categoryId = '00000000-0000-4000-8000-000000000002';
    const handlers = [
      'categories/index.get', 'categories/[id].get', 'categories/index.post', 'categories/[id].put',
      'topics/index.get', 'topics/[id].get', 'topics/index.post', 'topics/[id].patch',
      'topics/[id]/lock.put', 'topics/[id]/pin.put', 'posts/index.post', 'posts/[id].patch',
    ].map(path => fileURLToPath(new URL('../server/api/forum/' + path + '.ts', import.meta.url)));
    for (const path of handlers) vi.doMock(path, () => ({ default: vi.fn() }));
    try {
      const { registerForumTools } = await import('../server/mcp/forumTools');
      const update = vi.fn(async (_handler, _input) => ({}));
      const tools = new Map<string, (input: { topicId: string; categoryId?: string; title?: string }) => Promise<unknown>>();
      const server = { registerTool: (name: string, _schema: unknown, handler: never) => tools.set(name, handler) };
      let canModerate = true;
      registerForumTools(server as Parameters<typeof registerForumTools>[0],
        scope => scope === 'forum.edit' || (canModerate && scope === 'moderation.forum'), update);
      const edit = tools.get('edit_forum_topic')!;

      await edit({ topicId, categoryId });
      await edit({ topicId, title: 'Rename only' });
      canModerate = false;
      await edit({ topicId, categoryId });
      expect(update.mock.calls[0]?.[1]).toEqual({
        method: 'PATCH', params: { id: topicId }, body: { categoryId }, staffScope: 'moderation.forum',
      });
      expect(update.mock.calls[1]?.[1]).toEqual({
        method: 'PATCH', params: { id: topicId }, body: { title: 'Rename only' },
      });
      expect(update.mock.calls[2]?.[1]).not.toHaveProperty('staffScope');
    } finally {
      for (const path of handlers) vi.doUnmock(path);
      vi.resetModules();
    }
  });

  it('preserves browser-created category values and allows an explicit clear', () => {
    const existing = { name: 'Old', description: 'x'.repeat(501), order: 20_000 };
    expect(forumCategoryUpdateValues(existing, { name: 'Renamed' })).toEqual({
      name: 'Renamed', order: 20_000,
    });
    expect(forumCategoryUpdateValues(existing, { description: null })).toEqual({
      name: 'Old', description: null, order: 20_000,
    });
  });
});
