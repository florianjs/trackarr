import { describe, expect, it } from 'vitest';
import { forumCategoryUpdateValues, forumTopicEditInvocation } from '../shared/utils/mcpForum';

describe('MCP forum invocations', () => {
  it('uses the moderation identity for a title-only edit when granted', () => {
    expect(forumTopicEditInvocation('topic', { title: 'Updated' }, true)).toEqual({
      method: 'PATCH', params: { id: 'topic' }, body: { title: 'Updated' }, staffScope: 'moderation.forum',
    });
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
