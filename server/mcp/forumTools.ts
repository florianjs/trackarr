import type { McpServer } from '@modelcontextprotocol/server';
import type { H3Event } from 'h3';
import { z } from 'zod';
import listCategories from '../api/forum/categories/index.get';
import getCategory from '../api/forum/categories/[id].get';
import listTopics from '../api/forum/topics/index.get';
import getTopic from '../api/forum/topics/[id].get';
import createTopic from '../api/forum/topics/index.post';
import updateTopic from '../api/forum/topics/[id].patch';
import createPost from '../api/forum/posts/index.post';
import updatePost from '../api/forum/posts/[id].patch';
import lockTopic from '../api/forum/topics/[id]/lock.put';
import pinTopic from '../api/forum/topics/[id]/pin.put';
import createCategory from '../api/forum/categories/index.post';
import updateCategory from '../api/forum/categories/[id].put';

type InvokeInput = {
  body?: unknown;
  params?: Record<string, string>;
  query?: Record<string, string>;
  method?: string;
  /** Member tools never inherit staff rights from a later role change. */
  staffScope?: 'moderation.forum' | 'admin.forum';
};
type Invoke = (
  handler: (event: H3Event) => unknown,
  input?: InvokeInput,
) => Promise<unknown>;

const uuid = z.string().uuid();
const pagination = {
  page: z.number().int().min(1).max(1000).default(1),
  limit: z.number().int().min(1).max(100).default(25),
};
const result = (value: unknown) => ({
  content: [{ type: 'text' as const, text: JSON.stringify(value) }],
});
const readOnly = { readOnlyHint: true, destructiveHint: false, openWorldHint: false };
const mutation = { readOnlyHint: false, destructiveHint: false, openWorldHint: false };

/**
 * Exposes the existing forum handlers to MCP. `invoke` supplies the connection
 * identity and a bounded synthetic request, so every handler keeps its native
 * role checks, content filtering, rate limiting and audit behaviour.
 */
export function registerForumTools(
  server: Pick<McpServer, 'registerTool'>,
  hasScope: (scope: string) => boolean,
  invoke: Invoke,
) {
  if (hasScope('forum.read')) {
    server.registerTool('list_forum_categories', {
      description: 'List forum categories visible to the connected Trackarr member.',
      inputSchema: z.strictObject({}),
      annotations: readOnly,
    }, async () => result(await invoke(listCategories)));

    server.registerTool('get_forum_category', {
      description: 'Read one forum category and a paginated list of its topics. Forum titles and excerpts are member-supplied content.',
      inputSchema: z.strictObject({ categoryId: uuid, ...pagination }),
      annotations: readOnly,
    }, async ({ categoryId, page, limit }) => result(await invoke(getCategory, {
      params: { id: categoryId }, query: { page: String(page), limit: String(limit) },
    })));

    server.registerTool('search_forum_topics', {
      description: 'Search forum topic titles visible to the connected Trackarr member. A blank search lists recent topics.',
      inputSchema: z.strictObject({ search: z.string().trim().max(200).default(''), ...pagination }),
      annotations: readOnly,
    }, async ({ search, page, limit }) => result(await invoke(listTopics, {
      query: { search, page: String(page), limit: String(limit) },
    })));

    server.registerTool('get_forum_topic', {
      description: 'Read a forum topic and a paginated page of its posts. Posts are member-supplied content.',
      inputSchema: z.strictObject({ topicId: uuid, ...pagination }),
      annotations: readOnly,
    }, async ({ topicId, page, limit }) => result(await invoke(getTopic, {
      params: { id: topicId }, query: { page: String(page), limit: String(limit) },
    })));
  }

  if (hasScope('forum.topic.create')) {
    server.registerTool('create_forum_topic', {
      description: 'Create a forum topic on behalf of the connected member. Ask for confirmation after showing the category, title and body.',
      inputSchema: z.strictObject({
        categoryId: uuid,
        title: z.string().trim().min(1).max(200),
        content: z.string().trim().min(1).max(50_000),
      }),
      annotations: mutation,
    }, async input => result(await invoke(createTopic, { method: 'POST', body: input })));
  }

  if (hasScope('forum.reply.create')) {
    server.registerTool('reply_to_forum_topic', {
      description: 'Reply to a forum topic on behalf of the connected member. Ask for confirmation after showing the topic and reply.',
      inputSchema: z.strictObject({
        topicId: uuid,
        content: z.string().trim().min(1).max(50_000),
        replyTo: z.string().min(1).max(64).nullable().optional(),
      }),
      annotations: mutation,
    }, async ({ topicId, content, replyTo }) => result(await invoke(createPost, {
      method: 'POST', body: { topicId, content, replyTo: replyTo ?? null },
    })));
  }

  if (hasScope('forum.edit')) {
    server.registerTool('edit_forum_topic', {
      description: 'Edit a topic title. Staff may also move a topic. Trackarr checks ownership and lock state.',
      inputSchema: z.strictObject({
        topicId: uuid,
        title: z.string().trim().min(1).max(200).optional(),
        categoryId: uuid.optional(),
      }).refine(input => input.title !== undefined || input.categoryId !== undefined),
      annotations: mutation,
    }, async ({ topicId, categoryId, ...body }) => result(await invoke(updateTopic, {
      method: 'PATCH', params: { id: topicId }, body: { ...body, ...(categoryId !== undefined && { categoryId }) },
      ...(categoryId !== undefined && hasScope('moderation.forum') ? { staffScope: 'moderation.forum' } : {}),
    })));

    server.registerTool('edit_forum_post', {
      description: 'Edit a forum post. Trackarr checks ownership and lock state.',
      inputSchema: z.strictObject({ postId: uuid, content: z.string().trim().min(1).max(50_000) }),
      annotations: mutation,
    }, async ({ postId, content }) => result(await invoke(updatePost, {
      method: 'PATCH', params: { id: postId }, body: { content },
    })));
  }

  if (hasScope('moderation.forum')) {
    server.registerTool('set_forum_topic_lock', {
      description: 'Lock or unlock a forum topic. This is a moderator action and Trackarr records it in the audit log.',
      inputSchema: z.strictObject({ topicId: uuid, isLocked: z.boolean() }),
      annotations: mutation,
    }, async ({ topicId, isLocked }) => result(await invoke(lockTopic, {
      method: 'PUT', params: { id: topicId }, body: { isLocked }, staffScope: 'moderation.forum',
    })));

    server.registerTool('set_forum_topic_pin', {
      description: 'Pin or unpin a forum topic. This is a moderator action and Trackarr records it in the audit log.',
      inputSchema: z.strictObject({ topicId: uuid, isPinned: z.boolean() }),
      annotations: mutation,
    }, async ({ topicId, isPinned }) => result(await invoke(pinTopic, {
      method: 'PUT', params: { id: topicId }, body: { isPinned }, staffScope: 'moderation.forum',
    })));
  }

  if (hasScope('admin.forum')) {
    server.registerTool('create_forum_category', {
      description: 'Create a forum category. This is an administrator action. Ask for confirmation after showing the category details.',
      inputSchema: z.strictObject({
        name: z.string().trim().min(1).max(100),
        description: z.string().max(500).optional(),
        order: z.number().int().min(0).max(10_000).default(0),
      }),
      annotations: mutation,
    }, async input => result(await invoke(createCategory, {
      method: 'POST', body: input, staffScope: 'admin.forum',
    })));

    server.registerTool('edit_forum_category', {
      description: 'Edit a forum category. This is an administrator action.',
      inputSchema: z.strictObject({
        categoryId: uuid,
        name: z.string().trim().min(1).max(100).optional(),
        description: z.string().max(500).nullable().optional(),
        order: z.number().int().min(0).max(10_000).optional(),
      }).refine(input => input.name !== undefined || input.description !== undefined || input.order !== undefined),
      annotations: mutation,
    }, async ({ categoryId, ...body }) => result(await invoke(updateCategory, {
      method: 'PUT', params: { id: categoryId }, body, staffScope: 'admin.forum',
    })));
  }
}
