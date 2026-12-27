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
import { forumTopicEditInvocation } from '../../shared/utils/mcpForum';
import type { AddRestOperation, RestOperationInvoker } from './operations';

const uuid = z.string().uuid();
const page = z.number().int().min(1).max(1000).default(1);
const limit = z.number().int().min(1).max(100).default(25);
const read = { readOnlyHint: true, destructiveHint: false, openWorldHint: false };
const write = { readOnlyHint: false, destructiveHint: false, openWorldHint: false };

export function appendForumOperations(
  add: AddRestOperation,
  hasScope: (scope: string) => boolean,
  invoke: RestOperationInvoker,
) {
  if (hasScope('forum.read')) {
    add('list_forum_categories', {
      description: 'List forum categories visible to the authenticated account.',
      inputSchema: z.strictObject({}),
      annotations: read,
      run: () => invoke(listCategories),
    });
    add('get_forum_category', {
      description: 'Read one category and its topics.',
      inputSchema: z.strictObject({ categoryId: uuid, page, limit }),
      annotations: read,
      run: ({ categoryId, page, limit }) =>
        invoke(getCategory, { params: { id: categoryId }, query: { page: String(page), limit: String(limit) } }),
    });
    add('search_forum_topics', {
      description: 'Search forum topic titles visible to the authenticated account.',
      inputSchema: z.strictObject({ search: z.string().trim().max(200).default(''), page, limit }),
      annotations: read,
      run: ({ search, page, limit }) =>
        invoke(listTopics, { query: { search, page: String(page), limit: String(limit) } }),
    });
    add('get_forum_topic', {
      description: 'Read a forum topic and its posts.',
      inputSchema: z.strictObject({ topicId: uuid, page, limit }),
      annotations: read,
      run: ({ topicId, page, limit }) =>
        invoke(getTopic, { params: { id: topicId }, query: { page: String(page), limit: String(limit) } }),
    });
  }
  if (hasScope('forum.topic.create'))
    add('create_forum_topic', {
      description: 'Create a forum topic.',
      inputSchema: z.strictObject({
        categoryId: uuid,
        title: z.string().trim().min(1).max(200),
        content: z.string().trim().min(1).max(50_000),
      }),
      annotations: write,
      run: (body) => invoke(createTopic, { method: 'POST', body }),
    });
  if (hasScope('forum.reply.create'))
    add('reply_to_forum_topic', {
      description: 'Reply to a forum topic.',
      inputSchema: z.strictObject({
        topicId: uuid,
        content: z.string().trim().min(1).max(50_000),
        replyTo: z.string().min(1).max(64).nullable().optional(),
      }),
      annotations: write,
      run: ({ topicId, content, replyTo }) =>
        invoke(createPost, { method: 'POST', body: { topicId, content, replyTo: replyTo ?? null } }),
    });
  if (hasScope('forum.edit')) {
    add('edit_forum_topic', {
      description: 'Edit a topic title or move a topic with the moderation permission.',
      inputSchema: z
        .strictObject({
          topicId: uuid,
          title: z.string().trim().min(1).max(200).optional(),
          categoryId: uuid.optional(),
        })
        .refine((input) => input.title !== undefined || input.categoryId !== undefined),
      annotations: write,
      run: ({ topicId, ...body }) =>
        invoke(updateTopic, forumTopicEditInvocation(topicId, body, hasScope('moderation.forum'))),
    });
    add('edit_forum_post', {
      description: 'Edit a forum post.',
      inputSchema: z.strictObject({ postId: uuid, content: z.string().trim().min(1).max(50_000) }),
      annotations: write,
      run: ({ postId, content }) =>
        invoke(updatePost, { method: 'PATCH', params: { id: postId }, body: { content } }),
    });
  }
  if (hasScope('moderation.forum')) {
    add('set_forum_topic_lock', {
      description: 'Lock or unlock a forum topic.',
      inputSchema: z.strictObject({ topicId: uuid, isLocked: z.boolean() }),
      annotations: write,
      run: ({ topicId, isLocked }) =>
        invoke(lockTopic, {
          method: 'PUT',
          params: { id: topicId },
          body: { isLocked },
          staffScope: 'moderation.forum',
        }),
    });
    add('set_forum_topic_pin', {
      description: 'Pin or unpin a forum topic.',
      inputSchema: z.strictObject({ topicId: uuid, isPinned: z.boolean() }),
      annotations: write,
      run: ({ topicId, isPinned }) =>
        invoke(pinTopic, {
          method: 'PUT',
          params: { id: topicId },
          body: { isPinned },
          staffScope: 'moderation.forum',
        }),
    });
  }
  if (hasScope('admin.forum')) {
    add('create_forum_category', {
      description: 'Create a forum category.',
      inputSchema: z.strictObject({
        name: z.string().trim().min(1).max(100),
        description: z.string().max(500).optional(),
        order: z.number().int().min(0).max(10_000).default(0),
      }),
      annotations: write,
      run: (body) => invoke(createCategory, { method: 'POST', body, staffScope: 'admin.forum' }),
    });
    add('edit_forum_category', {
      description: 'Edit a forum category.',
      inputSchema: z
        .strictObject({
          categoryId: uuid,
          name: z.string().trim().min(1).max(100).optional(),
          description: z.string().max(500).nullable().optional(),
          order: z.number().int().min(0).max(10_000).optional(),
        })
        .refine(
          (input) => input.name !== undefined || input.description !== undefined || input.order !== undefined,
        ),
      annotations: write,
      run: ({ categoryId, ...body }) =>
        invoke(updateCategory, { method: 'PUT', params: { id: categoryId }, body, staffScope: 'admin.forum' }),
    });
  }
}
