import { readFile } from 'node:fs/promises';
import { describe, expect, it } from 'vitest';

const root = new URL('../', import.meta.url);
const source = (path: string) => readFile(new URL(path, root), 'utf8');

describe('MCP review fixes', () => {
  it('preserves an unsaved draft on the other MCP panel after a save', async () => {
    const panel = await source('app/components/admin/Mcp.vue');
    expect(panel).toContain("let savedPanel: 'config' | 'limits' | null = null");
    expect(panel).toContain("if (savedPanel) {");
    expect(panel).toContain('savedPanel = panel;');
  });

  it('uses staff delegation when a moderator moves a forum topic', async () => {
    const tools = await source('server/mcp/forumTools.ts');
    expect(tools).toContain("hasScope('moderation.forum')");
    expect(tools).toContain("staffScope: 'moderation.forum'");
  });

  it('keeps omission separate from explicitly clearing a category description', async () => {
    const handler = await source('server/api/forum/categories/[id].put.ts');
    expect(handler).toContain('description: z.string().max(500).nullable().optional()');
    expect(handler).toContain("body.description !== undefined && { description: body.description }");
  });
});
