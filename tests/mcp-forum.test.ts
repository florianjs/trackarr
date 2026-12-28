import { afterEach, describe, expect, it, vi } from 'vitest';
import { forumCategoryUpdateValues, forumTopicEditInvocation } from '../shared/utils/mcpForum';

describe('MCP forum invocations', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.resetModules();
  });

  it('uses the moderation identity for a title-only edit when granted', () => {
    expect(forumTopicEditInvocation('topic', { title: 'Updated' }, true)).toEqual({
      method: 'PATCH', params: { id: 'topic' }, body: { title: 'Updated' }, staffScope: 'moderation.forum',
    });
  });

  it('requires the moderation scope for any delegated category update', () => {
    expect(forumTopicEditInvocation('topic', { title: 'Updated' }, false)).not.toHaveProperty('staffScope');
    expect(forumTopicEditInvocation('topic', { categoryId: 'category' }, false))
      .toHaveProperty('staffScope', 'moderation.forum');
  });

  it('leaves the category untouched when the native request supplies its current value', async () => {
    const categoryId = 'c0d278c2-dd41-4fdb-a2d9-b2d9ddb06a42';
    const topic = { id: '52f4bb48-82e4-4d7d-a90e-0b66f09878d2', authorId: 'author', isLocked: false, categoryId };
    const set = vi.fn(() => ({ where: () => ({ returning: () => [topic] }) }));
    vi.doMock('~~/server/db', () => ({
      db: { query: { forumTopics: { findFirst: async () => topic } }, update: () => ({ set }) },
    }));
    vi.doMock('~~/server/db/schema', () => import('../server/db/schema'));
    vi.doMock('~~/server/utils/schemas', () => import('../server/utils/schemas'));
    vi.doMock('~~/shared/utils/contentRights', () => import('../shared/utils/contentRights'));
    vi.doMock('~~/server/utils/rateLimit', () => ({ rateLimit: vi.fn(), RATE_LIMITS: { mutation: {} } }));
    vi.doMock('~~/server/utils/slurFilter', () => ({ filterPublicText: async (value: string) => value }));
    vi.stubGlobal('defineEventHandler', handler => handler);
    vi.stubGlobal('requireAuthSession', () => ({ user: { id: topic.authorId } }));
    vi.stubGlobal('getRouterParam', () => topic.id);
    vi.stubGlobal('readBody', (body: unknown) => body);
    const { default: edit } = await import('../server/api/forum/topics/[id].patch');

    await edit({ title: 'Updated', categoryId } as never);
    expect(set).toHaveBeenCalledExactlyOnceWith({ title: 'Updated' });
    await expect(edit({ categoryId } as never)).resolves.toEqual(topic);
    expect(set).toHaveBeenCalledTimes(1);
  });

  it('preserves a category description when omitted and clears it when null', () => {
    const category = { name: 'Existing', description: 'Visible text', order: 4 };
    expect(forumCategoryUpdateValues(category, { name: 'Renamed' })).toEqual({
      name: 'Renamed', order: 4,
    });
    expect(forumCategoryUpdateValues(category, { description: null })).toEqual({
      name: 'Existing', description: null, order: 4,
    });
  });
});
